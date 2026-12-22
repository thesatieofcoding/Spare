extern crate std;

use soroban_sdk::{
    symbol_short,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, AuthorizedInvocation, Deployer as _, Events as _, Ledger as _,
        MockAuth, MockAuthInvoke,
    },
    vec, Address, BytesN, Env, IntoVal, String, Symbol, Val, Vec,
};

use crate::{Application, DataKey, Error, Foundations, FoundationsClient, Status, REASON_CODES};

// Explicit network parameters (mainnet values, as in the v1 registry tests);
// never rely on testutils defaults.
const MIN_PERSISTENT_TTL: u32 = 2_073_600;
const MAX_ENTRY_TTL: u32 = 3_110_400;
const MIN_TEMP_TTL: u32 = 17_280;
/// `Storage::max_ttl()` = max_entry_ttl - 1 under the explicit LedgerInfo.
const EXTEND_TO: u32 = MAX_ENTRY_TTL - 1;
const THRESHOLD: u32 = EXTEND_TO - 30 * 17_280;

fn setup() -> (Env, FoundationsClient<'static>, Address, Address) {
    let env = Env::default();
    env.ledger().with_mut(|l| {
        l.sequence_number = 1_000;
        l.min_persistent_entry_ttl = MIN_PERSISTENT_TTL;
        l.max_entry_ttl = MAX_ENTRY_TTL;
        l.min_temp_entry_ttl = MIN_TEMP_TTL;
    });
    let admin = Address::generate(&env);
    let id = env.register(Foundations, (admin.clone(),));
    let client = FoundationsClient::new(&env, &id);
    (env, client, id, admin)
}

fn s(env: &Env, v: &str) -> String {
    String::from_str(env, v)
}

fn h(env: &Env, b: u8) -> BytesN<32> {
    BytesN::from_array(env, &[b; 32])
}

fn r(env: &Env, code: &str) -> Symbol {
    Symbol::new(env, code)
}

fn app(
    env: &Env,
    name: &str,
    website: &str,
    evidence: u8,
    status: Status,
    reason: Option<&str>,
    note: Option<u8>,
) -> Application {
    Application {
        name: s(env, name),
        website: s(env, website),
        evidence_hash: h(env, evidence),
        status,
        reason: reason.map(|c| r(env, c)),
        note_hash: note.map(|b| h(env, b)),
    }
}

/// A new foundation that applied as "Uno" / uno.org / evidence 1. Needs mocked auths.
fn applicant(env: &Env, c: &FoundationsClient) -> Address {
    let a = Address::generate(env);
    c.apply(&a, &s(env, "Uno"), &s(env, "uno.org"), &h(env, 1));
    a
}

fn status_of(c: &FoundationsClient, a: &Address) -> Status {
    c.get(a).expect("application exists").status
}

fn ttl_of(env: &Env, id: &Address, account: &Address) -> u32 {
    env.as_contract(id, || env.storage().persistent().get_ttl(&DataKey::Application(account.clone())))
}

fn instance_ttl(env: &Env, id: &Address) -> u32 {
    env.as_contract(id, || env.storage().instance().get_ttl())
}

/// Client call authorized by exactly one address for exactly one invocation.
macro_rules! signed_by {
    ($c:expr, $id:expr, $who:expr, $f:expr, $args:expr) => {
        $c.mock_auths(&[MockAuth {
            address: $who,
            invoke: &MockAuthInvoke { contract: $id, fn_name: $f, args: $args, sub_invokes: &[] },
        }])
    };
}

fn only_auth(env: &Env, id: &Address, who: &Address, f: &str, args: Vec<Val>) -> std::vec::Vec<(Address, AuthorizedInvocation)> {
    std::vec![(
        who.clone(),
        AuthorizedInvocation {
            function: AuthorizedFunction::Contract((id.clone(), Symbol::new(env, f), args)),
            sub_invocations: std::vec![],
        }
    )]
}

// ---------- happy path ----------

#[test]
fn constructor_sets_the_admin() {
    let (_, c, _, admin) = setup();
    assert_eq!(c.admin(), admin);
    assert_eq!(c.pending_admin(), None);
}

#[test]
fn get_is_none_for_unknown() {
    let (env, c, _, _) = setup();
    assert_eq!(c.get(&Address::generate(&env)), None);
}

#[test]
fn apply_creates_a_pending_application() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = Address::generate(&env);
    c.apply(&a, &s(&env, "Fundación Uno"), &s(&env, "uno.org"), &h(&env, 7));
    assert_eq!(c.get(&a), Some(app(&env, "Fundación Uno", "uno.org", 7, Status::Pending, None, None)));
}

#[test]
fn approve_records_status_and_note() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.approve(&a, &h(&env, 9));
    assert_eq!(c.get(&a), Some(app(&env, "Uno", "uno.org", 1, Status::Approved, None, Some(9))));
}

#[test]
fn reject_records_reason_and_note() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.reject(&a, &r(&env, "R03"), &h(&env, 9));
    assert_eq!(c.get(&a), Some(app(&env, "Uno", "uno.org", 1, Status::Rejected, Some("R03"), Some(9))));
}

#[test]
fn suspend_records_reason_and_note() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.approve(&a, &h(&env, 8));
    c.suspend(&a, &r(&env, "R06"), &h(&env, 9));
    assert_eq!(c.get(&a), Some(app(&env, "Uno", "uno.org", 1, Status::Suspended, Some("R06"), Some(9))));
}

#[test]
fn withdraw_removes_the_application_and_allows_a_new_one() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.approve(&a, &h(&env, 9));
    c.withdraw(&a);
    assert_eq!(c.get(&a), None);
    c.apply(&a, &s(&env, "Uno"), &s(&env, "uno.org"), &h(&env, 1));
    assert_eq!(status_of(&c, &a), Status::Pending);
}

#[test]
fn applications_are_independent_per_account() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    let b = applicant(&env, &c);
    c.approve(&a, &h(&env, 9));
    c.reject(&b, &r(&env, "R01"), &h(&env, 9));
    assert_eq!(status_of(&c, &a), Status::Approved);
    assert_eq!(status_of(&c, &b), Status::Rejected);
    c.withdraw(&a);
    assert_eq!(c.get(&a), None);
    assert_eq!(status_of(&c, &b), Status::Rejected);
}

// ---------- only the foundation can apply, update (re-apply) or withdraw ----------

#[test]
fn apply_requires_the_foundations_own_auth() {
    let (env, c, id, _) = setup();
    let a = Address::generate(&env);
    let args = (a.clone(), s(&env, "Uno"), s(&env, "uno.org"), h(&env, 1));
    signed_by!(c, &id, &a, "apply", args.clone().into_val(&env))
        .apply(&a, &s(&env, "Uno"), &s(&env, "uno.org"), &h(&env, 1));
    assert_eq!(env.auths(), only_auth(&env, &id, &a, "apply", args.into_val(&env)));
}

#[test]
fn apply_signed_by_another_account_fails() {
    let (env, c, id, admin) = setup();
    let victim = Address::generate(&env);
    for signer in [Address::generate(&env), admin] {
        let args = (victim.clone(), s(&env, "Evil"), s(&env, "evil.org"), h(&env, 6));
        let res = signed_by!(c, &id, &signer, "apply", args.into_val(&env))
            .try_apply(&victim, &s(&env, "Evil"), &s(&env, "evil.org"), &h(&env, 6));
        assert!(res.is_err());
        assert_eq!(c.get(&victim), None);
    }
}

#[test]
fn update_signed_by_another_account_fails() {
    let (env, c, id, admin) = setup();
    env.mock_all_auths();
    let victim = applicant(&env, &c);
    c.approve(&victim, &h(&env, 9));
    env.mock_auths(&[]);
    for signer in [Address::generate(&env), admin] {
        let args = (victim.clone(), s(&env, "Evil"), s(&env, "evil.org"), h(&env, 6));
        let res = signed_by!(c, &id, &signer, "apply", args.into_val(&env))
            .try_apply(&victim, &s(&env, "Evil"), &s(&env, "evil.org"), &h(&env, 6));
        assert!(res.is_err());
        assert_eq!(c.get(&victim), Some(app(&env, "Uno", "uno.org", 1, Status::Approved, None, Some(9))));
    }
}

#[test]
fn withdraw_requires_the_foundations_own_auth() {
    let (env, c, id, admin) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    env.mock_auths(&[]);
    for signer in [Address::generate(&env), admin] {
        let res = signed_by!(c, &id, &signer, "withdraw", (a.clone(),).into_val(&env)).try_withdraw(&a);
        assert!(res.is_err());
        assert_eq!(status_of(&c, &a), Status::Pending);
    }
    signed_by!(c, &id, &a, "withdraw", (a.clone(),).into_val(&env)).withdraw(&a);
    assert_eq!(env.auths(), only_auth(&env, &id, &a, "withdraw", (a.clone(),).into_val(&env)));
    assert_eq!(c.get(&a), None);
}

#[test]
fn calls_without_any_auth_fail() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    env.mock_auths(&[]);
    let b = Address::generate(&env);
    assert!(c.try_apply(&b, &s(&env, "B"), &s(&env, "b.org"), &h(&env, 1)).is_err());
    assert!(c.try_apply(&a, &s(&env, "B"), &s(&env, "b.org"), &h(&env, 1)).is_err());
    assert!(c.try_approve(&a, &h(&env, 9)).is_err());
    assert!(c.try_reject(&a, &r(&env, "R01"), &h(&env, 9)).is_err());
    assert!(c.try_withdraw(&a).is_err());
    assert!(c.try_propose_admin(&b).is_err());
    assert_eq!(c.get(&b), None);
    assert_eq!(c.get(&a), Some(app(&env, "Uno", "uno.org", 1, Status::Pending, None, None)));
    assert_eq!(c.pending_admin(), None);
}

// ---------- only the admin can approve, reject or suspend ----------

#[test]
fn decisions_require_the_admins_auth() {
    let (env, c, id, admin) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    let b = applicant(&env, &c);
    env.mock_auths(&[]);

    let args = (a.clone(), h(&env, 9));
    signed_by!(c, &id, &admin, "approve", args.clone().into_val(&env)).approve(&a, &h(&env, 9));
    assert_eq!(env.auths(), only_auth(&env, &id, &admin, "approve", args.into_val(&env)));
    assert_eq!(status_of(&c, &a), Status::Approved);

    let args = (a.clone(), r(&env, "R02"), h(&env, 8));
    signed_by!(c, &id, &admin, "suspend", args.clone().into_val(&env)).suspend(&a, &r(&env, "R02"), &h(&env, 8));
    assert_eq!(env.auths(), only_auth(&env, &id, &admin, "suspend", args.into_val(&env)));
    assert_eq!(status_of(&c, &a), Status::Suspended);

    let args = (b.clone(), r(&env, "R04"), h(&env, 7));
    signed_by!(c, &id, &admin, "reject", args.clone().into_val(&env)).reject(&b, &r(&env, "R04"), &h(&env, 7));
    assert_eq!(env.auths(), only_auth(&env, &id, &admin, "reject", args.into_val(&env)));
    assert_eq!(status_of(&c, &b), Status::Rejected);
}

#[test]
fn decisions_signed_by_a_non_admin_fail() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let pending = applicant(&env, &c);
    let approved = applicant(&env, &c);
    c.approve(&approved, &h(&env, 9));
    env.mock_auths(&[]);
    let outsider = Address::generate(&env);

    let res = signed_by!(c, &id, &outsider, "approve", (pending.clone(), h(&env, 9)).into_val(&env))
        .try_approve(&pending, &h(&env, 9));
    assert!(res.is_err());
    let res = signed_by!(c, &id, &outsider, "reject", (pending.clone(), r(&env, "R01"), h(&env, 9)).into_val(&env))
        .try_reject(&pending, &r(&env, "R01"), &h(&env, 9));
    assert!(res.is_err());
    let res = signed_by!(c, &id, &outsider, "suspend", (approved.clone(), r(&env, "R01"), h(&env, 9)).into_val(&env))
        .try_suspend(&approved, &r(&env, "R01"), &h(&env, 9));
    assert!(res.is_err());

    assert_eq!(status_of(&c, &pending), Status::Pending);
    assert_eq!(status_of(&c, &approved), Status::Approved);
}

#[test]
fn a_foundation_cannot_approve_itself() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    env.mock_auths(&[]);
    let res = signed_by!(c, &id, &a, "approve", (a.clone(), h(&env, 9)).into_val(&env)).try_approve(&a, &h(&env, 9));
    assert!(res.is_err());
    assert_eq!(status_of(&c, &a), Status::Pending);
}

#[test]
fn the_admin_account_cannot_approve_its_own_application() {
    let (env, c, _, admin) = setup();
    env.mock_all_auths();
    c.apply(&admin, &s(&env, "Admin"), &s(&env, "admin.org"), &h(&env, 1));
    assert_eq!(c.try_approve(&admin, &h(&env, 9)), Err(Ok(Error::SelfApproval)));
    assert_eq!(status_of(&c, &admin), Status::Pending);
}

// ---------- status changes ----------

#[test]
fn editing_an_approved_entry_returns_it_to_pending() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    // name, website, evidence: each change on its own returns the entry to Pending.
    for (name, website, evidence) in [("Dos", "uno.org", 1u8), ("Uno", "dos.org", 1), ("Uno", "uno.org", 2)] {
        let a = applicant(&env, &c);
        c.approve(&a, &h(&env, 9));
        c.apply(&a, &s(&env, name), &s(&env, website), &h(&env, evidence));
        assert_eq!(c.get(&a), Some(app(&env, name, website, evidence, Status::Pending, None, None)));
    }
}

#[test]
fn reapplying_with_the_same_data_returns_to_pending() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.approve(&a, &h(&env, 9));
    c.apply(&a, &s(&env, "Uno"), &s(&env, "uno.org"), &h(&env, 1));
    assert_eq!(c.get(&a), Some(app(&env, "Uno", "uno.org", 1, Status::Pending, None, None)));
}

#[test]
fn reapplying_after_reject_or_suspend_returns_to_pending() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let rejected = applicant(&env, &c);
    c.reject(&rejected, &r(&env, "R03"), &h(&env, 9));
    let suspended = applicant(&env, &c);
    c.approve(&suspended, &h(&env, 8));
    c.suspend(&suspended, &r(&env, "R02"), &h(&env, 9));
    for a in [rejected, suspended] {
        c.apply(&a, &s(&env, "Uno"), &s(&env, "uno.org"), &h(&env, 3));
        assert_eq!(c.get(&a), Some(app(&env, "Uno", "uno.org", 3, Status::Pending, None, None)));
    }
}

#[test]
fn approve_only_from_pending() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let approved = applicant(&env, &c);
    c.approve(&approved, &h(&env, 9));
    let rejected = applicant(&env, &c);
    c.reject(&rejected, &r(&env, "R01"), &h(&env, 9));
    let suspended = applicant(&env, &c);
    c.approve(&suspended, &h(&env, 9));
    c.suspend(&suspended, &r(&env, "R01"), &h(&env, 9));
    for (a, st) in [(approved, Status::Approved), (rejected, Status::Rejected), (suspended, Status::Suspended)] {
        assert_eq!(c.try_approve(&a, &h(&env, 5)), Err(Ok(Error::InvalidStatus)));
        assert_eq!(status_of(&c, &a), st);
    }
}

#[test]
fn reject_only_from_pending() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let approved = applicant(&env, &c);
    c.approve(&approved, &h(&env, 9));
    let rejected = applicant(&env, &c);
    c.reject(&rejected, &r(&env, "R01"), &h(&env, 9));
    let suspended = applicant(&env, &c);
    c.approve(&suspended, &h(&env, 9));
    c.suspend(&suspended, &r(&env, "R01"), &h(&env, 9));
    for (a, st) in [(approved, Status::Approved), (rejected, Status::Rejected), (suspended, Status::Suspended)] {
        assert_eq!(c.try_reject(&a, &r(&env, "R07"), &h(&env, 5)), Err(Ok(Error::InvalidStatus)));
        assert_eq!(status_of(&c, &a), st);
    }
}

#[test]
fn suspend_only_from_approved() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let pending = applicant(&env, &c);
    let rejected = applicant(&env, &c);
    c.reject(&rejected, &r(&env, "R01"), &h(&env, 9));
    let suspended = applicant(&env, &c);
    c.approve(&suspended, &h(&env, 9));
    c.suspend(&suspended, &r(&env, "R01"), &h(&env, 9));
    for (a, st) in [(pending, Status::Pending), (rejected, Status::Rejected), (suspended, Status::Suspended)] {
        assert_eq!(c.try_suspend(&a, &r(&env, "R07"), &h(&env, 5)), Err(Ok(Error::InvalidStatus)));
        assert_eq!(status_of(&c, &a), st);
    }
}

#[test]
fn calls_on_unknown_accounts_are_not_found() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = Address::generate(&env);
    assert_eq!(c.try_approve(&a, &h(&env, 9)), Err(Ok(Error::NotFound)));
    assert_eq!(c.try_reject(&a, &r(&env, "R01"), &h(&env, 9)), Err(Ok(Error::NotFound)));
    assert_eq!(c.try_suspend(&a, &r(&env, "R01"), &h(&env, 9)), Err(Ok(Error::NotFound)));
    assert_eq!(c.try_withdraw(&a), Err(Ok(Error::NotFound)));
}

// ---------- reason codes ----------

#[test]
fn every_published_reason_code_is_accepted() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    for code in REASON_CODES {
        let a = applicant(&env, &c);
        c.reject(&a, &r(&env, code), &h(&env, 9));
        assert_eq!(c.get(&a).unwrap().reason, Some(r(&env, code)));
        let b = applicant(&env, &c);
        c.approve(&b, &h(&env, 8));
        c.suspend(&b, &r(&env, code), &h(&env, 9));
        assert_eq!(c.get(&b).unwrap().reason, Some(r(&env, code)));
    }
}

#[test]
fn invalid_reason_codes_are_rejected() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let pending = applicant(&env, &c);
    let approved = applicant(&env, &c);
    c.approve(&approved, &h(&env, 9));
    for bad in ["R00", "R08", "R99", "r01", "R1", "R010", "R", "OTHER", "approve", ""] {
        assert_eq!(
            c.try_reject(&pending, &r(&env, bad), &h(&env, 9)),
            Err(Ok(Error::InvalidReason)),
            "reject with {bad:?} should be rejected"
        );
        assert_eq!(
            c.try_suspend(&approved, &r(&env, bad), &h(&env, 9)),
            Err(Ok(Error::InvalidReason)),
            "suspend with {bad:?} should be rejected"
        );
    }
    assert_eq!(status_of(&c, &pending), Status::Pending);
    assert_eq!(status_of(&c, &approved), Status::Approved);
}

// ---------- name and website (same rules as the v1 registry) ----------

const BAD_NAME_CHARS: [&str; 20] = [
    "\u{202A}", "\u{202E}", "\u{2066}", "\u{2069}", "\u{200E}", "\u{200F}", "\u{061C}",
    "\u{200B}", "\u{200C}", "\u{200D}", "\u{2060}", "\u{FEFF}", "\n", "\t", "\0", "\u{1F}",
    "\u{7F}", "\u{80}", "\u{9F}", "\r",
];

#[test]
fn name_validation() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = Address::generate(&env);
    let w = s(&env, "uno.org");
    let e = h(&env, 1);
    for bad in [std::string::String::new(), "n".repeat(65), "ñ".repeat(33), " Uno".into(), "Uno ".into(), " ".into()] {
        assert_eq!(c.try_apply(&a, &s(&env, &bad), &w, &e), Err(Ok(Error::InvalidName)), "{bad:?}");
    }
    for ch in BAD_NAME_CHARS {
        let name = std::format!("Fund{ch}acion");
        assert_eq!(c.try_apply(&a, &s(&env, &name), &w, &e), Err(Ok(Error::InvalidName)), "{ch:?}");
    }
    for bytes in [&[0xFFu8, 0xFE][..], &[b'a', 0xC3][..], &[0xC0, 0x80][..], &[0xED, 0xA0, 0x80][..]] {
        assert_eq!(c.try_apply(&a, &String::from_bytes(&env, bytes), &w, &e), Err(Ok(Error::InvalidName)));
    }
    assert_eq!(c.get(&a), None);
    for good in ["n".repeat(64), "Fundación Esperanza".into(), "日本語 財団".into(), "Fondation d'Été".into()] {
        let a = Address::generate(&env);
        c.apply(&a, &s(&env, &good), &w, &e);
        assert_eq!(c.get(&a).unwrap().name, s(&env, &good));
    }
}

#[test]
fn website_validation() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = Address::generate(&env);
    let n = s(&env, "Uno");
    let e = h(&env, 1);
    for bad in ["", "https://uno.org", "uno.org/", "Uno.org", "uno.org:8080", "uno", "192.168.0.1", "uno.org\n"] {
        assert_eq!(c.try_apply(&a, &n, &s(&env, bad), &e), Err(Ok(Error::InvalidWebsite)), "{bad:?}");
    }
    for ch in BAD_NAME_CHARS {
        let site = std::format!("uno{ch}.org");
        assert_eq!(c.try_apply(&a, &n, &s(&env, &site), &e), Err(Ok(Error::InvalidWebsite)), "{ch:?}");
    }
    assert_eq!(c.try_apply(&a, &n, &s(&env, &"w".repeat(254)), &e), Err(Ok(Error::InvalidWebsite)));
    assert_eq!(c.get(&a), None);
}

/// Shared with the v1 registry and spare-sdk (packages/spare-sdk/test/hostname-parity.test.ts).
const HOSTNAME_VECTORS: &str = include_str!("../../../fixtures/hostname-vectors.txt");

#[test]
fn website_matches_shared_hostname_vectors() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let n = s(&env, "Uno");
    let e = h(&env, 1);
    let mut seen = 0;
    for line in HOSTNAME_VECTORS.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('#')) {
        let (verdict, host) = line.split_once('|').expect("vector line is verdict|host");
        let a = Address::generate(&env);
        let res = c.try_apply(&a, &n, &s(&env, host), &e);
        match verdict {
            "accept" => assert_eq!(res, Ok(Ok(())), "contract should accept {host:?}"),
            "reject" => assert_eq!(res, Err(Ok(Error::InvalidWebsite)), "contract should reject {host:?}"),
            other => panic!("unknown verdict {other:?}"),
        }
        seen += 1;
    }
    assert!(seen >= 20, "vector file looks truncated: {seen}");
}

#[test]
fn invalid_edits_leave_an_approved_entry_unchanged() {
    let (env, c, _, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.approve(&a, &h(&env, 9));
    assert_eq!(c.try_apply(&a, &s(&env, ""), &s(&env, "uno.org"), &h(&env, 2)), Err(Ok(Error::InvalidName)));
    assert_eq!(c.try_apply(&a, &s(&env, "Uno"), &s(&env, "https://uno.org"), &h(&env, 2)), Err(Ok(Error::InvalidWebsite)));
    assert_eq!(c.get(&a), Some(app(&env, "Uno", "uno.org", 1, Status::Approved, None, Some(9))));
}

// ---------- two-step admin rotation ----------

#[test]
fn admin_rotation_is_two_step() {
    let (env, c, id, old) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    let b = applicant(&env, &c);
    let new = Address::generate(&env);
    env.mock_auths(&[]);

    signed_by!(c, &id, &old, "propose_admin", (new.clone(),).into_val(&env)).propose_admin(&new);
    assert_eq!(env.auths(), only_auth(&env, &id, &old, "propose_admin", (new.clone(),).into_val(&env)));
    // Proposed, not yet accepted: the old admin still decides.
    assert_eq!(c.admin(), old);
    assert_eq!(c.pending_admin(), Some(new.clone()));
    signed_by!(c, &id, &old, "approve", (a.clone(), h(&env, 9)).into_val(&env)).approve(&a, &h(&env, 9));
    assert_eq!(status_of(&c, &a), Status::Approved);

    signed_by!(c, &id, &new, "accept_admin", Vec::<Val>::new(&env)).accept_admin();
    assert_eq!(env.auths(), only_auth(&env, &id, &new, "accept_admin", Vec::<Val>::new(&env)));
    assert_eq!(c.admin(), new);
    assert_eq!(c.pending_admin(), None);

    // After the rotation only the new admin decides.
    let res = signed_by!(c, &id, &old, "approve", (b.clone(), h(&env, 9)).into_val(&env)).try_approve(&b, &h(&env, 9));
    assert!(res.is_err());
    assert_eq!(status_of(&c, &b), Status::Pending);
    signed_by!(c, &id, &new, "approve", (b.clone(), h(&env, 9)).into_val(&env)).approve(&b, &h(&env, 9));
    assert_eq!(status_of(&c, &b), Status::Approved);
}

#[test]
fn propose_admin_requires_the_current_admins_auth() {
    let (env, c, id, admin) = setup();
    let outsider = Address::generate(&env);
    let res = signed_by!(c, &id, &outsider, "propose_admin", (outsider.clone(),).into_val(&env))
        .try_propose_admin(&outsider);
    assert!(res.is_err());
    assert_eq!(c.pending_admin(), None);
    assert_eq!(c.admin(), admin);
}

#[test]
fn accept_admin_requires_the_proposed_admins_auth() {
    let (env, c, id, admin) = setup();
    env.mock_all_auths();
    let new = Address::generate(&env);
    c.propose_admin(&new);
    env.mock_auths(&[]);
    for signer in [Address::generate(&env), admin.clone()] {
        let res = signed_by!(c, &id, &signer, "accept_admin", Vec::<Val>::new(&env)).try_accept_admin();
        assert!(res.is_err());
        assert_eq!(c.admin(), admin);
        assert_eq!(c.pending_admin(), Some(new.clone()));
    }
}

#[test]
fn accept_admin_without_a_proposal_fails() {
    let (env, c, _, admin) = setup();
    env.mock_all_auths();
    assert_eq!(c.try_accept_admin(), Err(Ok(Error::NoPendingAdmin)));
    assert_eq!(c.admin(), admin);
}

#[test]
fn a_new_proposal_replaces_the_previous_one() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let first = Address::generate(&env);
    let second = Address::generate(&env);
    c.propose_admin(&first);
    c.propose_admin(&second);
    assert_eq!(c.pending_admin(), Some(second.clone()));
    env.mock_auths(&[]);
    let res = signed_by!(c, &id, &first, "accept_admin", Vec::<Val>::new(&env)).try_accept_admin();
    assert!(res.is_err());
    signed_by!(c, &id, &second, "accept_admin", Vec::<Val>::new(&env)).accept_admin();
    assert_eq!(c.admin(), second);
}

// ---------- events ----------

fn event(env: &Env, id: &Address, kind: &str, topic: &Address, data: Val) -> Vec<(Address, Vec<Val>, Val)> {
    vec![
        env,
        (id.clone(), (symbol_short!("spare"), Symbol::new(env, kind), topic.clone()).into_val(env), data),
    ]
}

#[test]
fn apply_emits_event() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    let data = (s(&env, "Uno"), s(&env, "uno.org"), h(&env, 1)).into_val(&env);
    assert_eq!(env.events().all(), event(&env, &id, "apply", &a, data));
}

#[test]
fn decisions_emit_events_with_reason_and_note_hash() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.approve(&a, &h(&env, 9));
    assert_eq!(env.events().all(), event(&env, &id, "approve", &a, (h(&env, 9),).into_val(&env)));
    c.suspend(&a, &r(&env, "R05"), &h(&env, 8));
    assert_eq!(env.events().all(), event(&env, &id, "suspend", &a, (r(&env, "R05"), h(&env, 8)).into_val(&env)));
    let b = applicant(&env, &c);
    c.reject(&b, &r(&env, "R04"), &h(&env, 7));
    assert_eq!(env.events().all(), event(&env, &id, "reject", &b, (r(&env, "R04"), h(&env, 7)).into_val(&env)));
}

#[test]
fn withdraw_emits_event_with_last_values() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    c.withdraw(&a);
    let data = (s(&env, "Uno"), s(&env, "uno.org")).into_val(&env);
    assert_eq!(env.events().all(), event(&env, &id, "withdraw", &a, data));
}

#[test]
fn admin_rotation_emits_events() {
    let (env, c, id, old) = setup();
    env.mock_all_auths();
    let new = Address::generate(&env);
    c.propose_admin(&new);
    assert_eq!(env.events().all(), event(&env, &id, "propose_admin", &old, (new.clone(),).into_val(&env)));
    c.accept_admin();
    assert_eq!(env.events().all(), event(&env, &id, "accept_admin", &new, (old.clone(),).into_val(&env)));
}

#[test]
fn failed_calls_emit_no_events() {
    let (env, c, _, admin) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    let unknown = Address::generate(&env);
    let checks: [&dyn Fn() -> bool; 8] = [
        &|| c.try_apply(&unknown, &s(&env, ""), &s(&env, "uno.org"), &h(&env, 1)).is_err(),
        &|| c.try_apply(&unknown, &s(&env, "Uno"), &s(&env, "uno"), &h(&env, 1)).is_err(),
        &|| c.try_approve(&unknown, &h(&env, 9)).is_err(),
        &|| c.try_suspend(&a, &r(&env, "R01"), &h(&env, 9)).is_err(),
        &|| c.try_reject(&a, &r(&env, "R08"), &h(&env, 9)).is_err(),
        &|| c.try_withdraw(&unknown).is_err(),
        &|| c.try_accept_admin().is_err(),
        &|| {
            c.apply(&admin, &s(&env, "Admin"), &s(&env, "admin.org"), &h(&env, 1));
            c.try_approve(&admin, &h(&env, 9)).is_err()
        },
    ];
    for (i, failed) in checks.iter().enumerate() {
        assert!(failed(), "call {i} should fail");
        assert_eq!(env.events().all().events().len(), 0, "call {i} emitted events");
    }
}

// ---------- TTL ----------

#[test]
fn constructor_extends_the_instance_ttl_to_max() {
    let (env, _, id, _) = setup();
    assert_eq!(instance_ttl(&env, &id), EXTEND_TO);
}

#[test]
fn apply_extends_the_entry_ttl_to_max() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    let ttl = ttl_of(&env, &id, &a);
    assert_eq!(ttl, EXTEND_TO);
    assert!(ttl >= MIN_PERSISTENT_TTL);
}

#[test]
fn every_write_re_extends_entry_and_instance_after_decay() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    let decay = |env: &Env| env.ledger().with_mut(|l| l.sequence_number += EXTEND_TO - THRESHOLD + 10);
    let writes: [&dyn Fn(); 4] = [
        &|| c.approve(&a, &h(&env, 9)),
        &|| c.suspend(&a, &r(&env, "R01"), &h(&env, 9)),
        &|| c.apply(&a, &s(&env, "Uno"), &s(&env, "uno.org"), &h(&env, 2)),
        &|| c.reject(&a, &r(&env, "R01"), &h(&env, 9)),
    ];
    for (i, write) in writes.iter().enumerate() {
        decay(&env);
        assert!(ttl_of(&env, &id, &a) < THRESHOLD);
        assert!(instance_ttl(&env, &id) < THRESHOLD);
        write();
        assert_eq!(ttl_of(&env, &id, &a), EXTEND_TO, "write {i} did not extend the entry");
        assert_eq!(instance_ttl(&env, &id), EXTEND_TO, "write {i} did not extend the instance");
    }
}

#[test]
fn admin_rotation_re_extends_the_instance_after_decay() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let decay = |env: &Env| env.ledger().with_mut(|l| l.sequence_number += EXTEND_TO - THRESHOLD + 10);
    decay(&env);
    c.propose_admin(&Address::generate(&env));
    assert_eq!(instance_ttl(&env, &id), EXTEND_TO);
    decay(&env);
    c.accept_admin();
    assert_eq!(instance_ttl(&env, &id), EXTEND_TO);
}

/// Rent for the contract code at `max_ttl` is above the fee a transaction can carry on testnet, so
/// the code is extended on its own (`ExtendFootprintTTL`, no auth), never inside a contract call.
#[test]
fn no_call_extends_the_contract_code_ttl() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let code_ttl = || env.deployer().get_contract_code_ttl(&id);
    assert_eq!(code_ttl(), MIN_PERSISTENT_TTL - 1, "constructor");
    let a = applicant(&env, &c);
    c.approve(&a, &h(&env, 9));
    c.suspend(&a, &r(&env, "R01"), &h(&env, 9));
    c.withdraw(&a);
    c.propose_admin(&Address::generate(&env));
    c.accept_admin();
    assert_eq!(code_ttl(), MIN_PERSISTENT_TTL - 1);
}

#[test]
fn writes_above_threshold_do_not_reduce_ttl() {
    let (env, c, id, _) = setup();
    env.mock_all_auths();
    let a = applicant(&env, &c);
    env.ledger().with_mut(|l| l.sequence_number += 10);
    let before = ttl_of(&env, &id, &a);
    assert!(before > THRESHOLD);
    c.approve(&a, &h(&env, 9));
    assert_eq!(ttl_of(&env, &id, &a), before);
}
