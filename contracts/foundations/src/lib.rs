//! Spare foundation approvals (`spare-foundations`).
//!
//! An opt-in trust layer on top of the open v1 registry. A foundation applies
//! with its own account; an admin account (a classic multisig account, so its
//! own thresholds decide who signs) approves, rejects or suspends. Any new
//! application, including an edit of an approved one, goes back to `Pending`.
//! No funds, no token handling, no upgrade function. See README.md.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    String, Symbol,
};

/// Max name length, in UTF-8 bytes (same as the v1 registry).
pub const MAX_NAME_BYTES: u32 = 64;
/// Max website length, in bytes (DNS name limit).
pub const MAX_WEBSITE_BYTES: u32 = 253;

/// Ledgers per day at ~5s per ledger.
const DAY_IN_LEDGERS: u32 = 17_280;
/// Refresh window, as in the v1 registry: a write bumps the TTL once less than
/// `max_ttl - REFRESH_WINDOW` remains, i.e. about 30 days after the last bump.
const REFRESH_WINDOW: u32 = 30 * DAY_IN_LEDGERS;

/// Reason codes for `reject` and `suspend` (docs/approval-policy.md).
pub const REASON_CODES: [&str; 7] = ["R01", "R02", "R03", "R04", "R05", "R06", "R07"];

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    NotFound = 1,
    InvalidName = 2,
    InvalidWebsite = 3,
    InvalidReason = 4,
    InvalidStatus = 5,
    SelfApproval = 6,
    NoPendingAdmin = 7,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    /// Instance storage: the current admin account.
    Admin,
    /// Instance storage: the proposed admin, until it accepts.
    PendingAdmin,
    /// Persistent storage: one application per foundation account.
    Application(Address),
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Status {
    Pending,
    Approved,
    Rejected,
    Suspended,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Application {
    pub name: String,
    pub website: String,
    /// SHA-256 of the exact bytes of `https://<website>/.well-known/spare-evidence.json`.
    pub evidence_hash: BytesN<32>,
    pub status: Status,
    /// Reason code of the last `reject` or `suspend`; `None` otherwise.
    pub reason: Option<Symbol>,
    /// SHA-256 of the public decision note of the last decision; `None` while pending.
    pub note_hash: Option<BytesN<32>>,
}

// Topics: ("spare", "<kind>", account). Data: a vec of the remaining fields.
#[contractevent(topics = ["spare", "apply"], data_format = "vec")]
pub struct Applied {
    #[topic]
    pub account: Address,
    pub name: String,
    pub website: String,
    pub evidence_hash: BytesN<32>,
}

#[contractevent(topics = ["spare", "approve"], data_format = "vec")]
pub struct Approved {
    #[topic]
    pub account: Address,
    pub note_hash: BytesN<32>,
}

#[contractevent(topics = ["spare", "reject"], data_format = "vec")]
pub struct Rejected {
    #[topic]
    pub account: Address,
    pub reason: Symbol,
    pub note_hash: BytesN<32>,
}

#[contractevent(topics = ["spare", "suspend"], data_format = "vec")]
pub struct Suspended {
    #[topic]
    pub account: Address,
    pub reason: Symbol,
    pub note_hash: BytesN<32>,
}

#[contractevent(topics = ["spare", "withdraw"], data_format = "vec")]
pub struct Withdrawn {
    #[topic]
    pub account: Address,
    pub name: String,
    pub website: String,
}

// Topics: ("spare", "propose_admin", current admin). Data: [proposed].
#[contractevent(topics = ["spare", "propose_admin"], data_format = "vec")]
pub struct AdminProposed {
    #[topic]
    pub admin: Address,
    pub proposed: Address,
}

// Topics: ("spare", "accept_admin", new admin). Data: [previous].
#[contractevent(topics = ["spare", "accept_admin"], data_format = "vec")]
pub struct AdminAccepted {
    #[topic]
    pub admin: Address,
    pub previous: Address,
}

/// Bidirectional controls and zero-width characters (not covered by
/// `char::is_control`, which only matches C0/C1/DEL). Copied from the v1
/// registry, which is immutable and is not changed.
fn is_invisible(c: char) -> bool {
    matches!(c,
        '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}' | '\u{200E}' | '\u{200F}' | '\u{061C}'
        | '\u{200B}'..='\u{200D}' | '\u{2060}' | '\u{FEFF}')
}

/// 1..=64 bytes of valid UTF-8, no control, bidi or zero-width characters, and
/// no leading or trailing whitespace (same rule as the v1 registry).
fn validate_name(name: &String) -> Result<(), Error> {
    let len = name.len();
    if len == 0 || len > MAX_NAME_BYTES {
        return Err(Error::InvalidName);
    }
    let mut buf = [0u8; MAX_NAME_BYTES as usize];
    let buf = &mut buf[..len as usize];
    name.copy_into_slice(buf);
    let text = core::str::from_utf8(buf).map_err(|_| Error::InvalidName)?;
    if text.chars().any(|c| c.is_control() || is_invisible(c)) {
        return Err(Error::InvalidName);
    }
    if text.starts_with(char::is_whitespace) || text.ends_with(char::is_whitespace) {
        return Err(Error::InvalidName);
    }
    Ok(())
}

/// Max DNS label length, in bytes.
const MAX_LABEL_BYTES: usize = 63;

/// Lowercase ASCII hostname (same rule as the v1 registry and the SDK; shared
/// vectors in `fixtures/hostname-vectors.txt`).
fn validate_website(website: &String) -> Result<(), Error> {
    let len = website.len();
    if len == 0 || len > MAX_WEBSITE_BYTES {
        return Err(Error::InvalidWebsite);
    }
    let mut buf = [0u8; MAX_WEBSITE_BYTES as usize];
    let buf = &mut buf[..len as usize];
    website.copy_into_slice(buf);
    let allowed = |b: &u8| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'.' || *b == b'-';
    if !buf.iter().all(allowed) || !buf.contains(&b'.') {
        return Err(Error::InvalidWebsite);
    }
    let tld = buf.rsplit(|b| *b == b'.').next().unwrap_or(&[]);
    if tld.len() < 2 || !tld.iter().all(u8::is_ascii_lowercase) {
        return Err(Error::InvalidWebsite);
    }
    for label in buf.split(|b| *b == b'.') {
        let bad = label.is_empty()
            || label.len() > MAX_LABEL_BYTES
            || label[0] == b'-'
            || label[label.len() - 1] == b'-';
        if bad {
            return Err(Error::InvalidWebsite);
        }
    }
    Ok(())
}

fn validate_reason(env: &Env, reason: &Symbol) -> Result<(), Error> {
    if REASON_CODES.iter().any(|code| Symbol::new(env, code) == *reason) {
        Ok(())
    } else {
        Err(Error::InvalidReason)
    }
}

fn load(env: &Env, account: &Address) -> Option<Application> {
    env.storage().persistent().get(&DataKey::Application(account.clone()))
}

/// Write the application and extend its TTL and the instance TTL.
fn save(env: &Env, account: &Address, a: &Application) {
    let key = DataKey::Application(account.clone());
    env.storage().persistent().set(&key, a);
    let (threshold, extend_to) = ttl_window(env);
    env.storage().persistent().extend_ttl(&key, threshold, extend_to);
    extend_instance(env);
}

/// Extend to the network maximum, read at call time, so no hard-coded value
/// can exceed a future `max_entry_ttl` (same scheme as the v1 registry).
fn ttl_window(env: &Env) -> (u32, u32) {
    let extend_to = env.storage().max_ttl();
    (extend_to.saturating_sub(REFRESH_WINDOW), extend_to)
}

/// The instance holds the admin. Only the instance is extended: `instance().extend_ttl` would also
/// extend the contract code, whose rent at `max_ttl` can exceed the fee one transaction can carry.
/// Anyone can extend the code separately with `ExtendFootprintTTL`, which needs no auth.
fn extend_instance(env: &Env) {
    let (threshold, extend_to) = ttl_window(env);
    env.deployer().extend_ttl_for_contract_instance(env.current_contract_address(), threshold, extend_to);
}

fn admin(env: &Env) -> Address {
    env.storage().instance().get(&DataKey::Admin).expect("admin is set in the constructor")
}

/// Admin decision on an existing application: checks the admin's auth, the
/// current status, and stores the new status, reason and note hash.
fn decide(
    env: &Env,
    account: &Address,
    from: Status,
    to: Status,
    reason: Option<Symbol>,
    note_hash: &BytesN<32>,
) -> Result<Application, Error> {
    let admin = admin(env);
    admin.require_auth();
    if let Some(reason) = &reason {
        validate_reason(env, reason)?;
    }
    let mut a = load(env, account).ok_or(Error::NotFound)?;
    if a.status != from {
        return Err(Error::InvalidStatus);
    }
    a.status = to;
    a.reason = reason;
    a.note_hash = Some(note_hash.clone());
    save(env, account, &a);
    Ok(a)
}

#[contract]
pub struct Foundations;

#[contractimpl]
impl Foundations {
    /// Set the initial admin account.
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&DataKey::Admin, &admin);
        extend_instance(&env);
    }

    /// Create or resubmit the application of `account`, always in `Pending`:
    /// any edit of an approved application goes back to review. Signed by the
    /// foundation's own account.
    pub fn apply(
        env: Env,
        account: Address,
        name: String,
        website: String,
        evidence_hash: BytesN<32>,
    ) -> Result<(), Error> {
        account.require_auth();
        validate_name(&name)?;
        validate_website(&website)?;
        let a = Application {
            name: name.clone(),
            website: website.clone(),
            evidence_hash: evidence_hash.clone(),
            status: Status::Pending,
            reason: None,
            note_hash: None,
        };
        save(&env, &account, &a);
        Applied { account, name, website, evidence_hash }.publish(&env);
        Ok(())
    }

    /// Admin only. `Pending` -> `Approved`. The admin account cannot approve
    /// its own application.
    pub fn approve(env: Env, account: Address, note_hash: BytesN<32>) -> Result<(), Error> {
        if account == admin(&env) {
            return Err(Error::SelfApproval);
        }
        decide(&env, &account, Status::Pending, Status::Approved, None, &note_hash)?;
        Approved { account, note_hash }.publish(&env);
        Ok(())
    }

    /// Admin only. `Pending` -> `Rejected`, with a reason code `R01`..`R07`.
    pub fn reject(env: Env, account: Address, reason: Symbol, note_hash: BytesN<32>) -> Result<(), Error> {
        decide(&env, &account, Status::Pending, Status::Rejected, Some(reason.clone()), &note_hash)?;
        Rejected { account, reason, note_hash }.publish(&env);
        Ok(())
    }

    /// Admin only. `Approved` -> `Suspended`, with a reason code `R01`..`R07`.
    pub fn suspend(env: Env, account: Address, reason: Symbol, note_hash: BytesN<32>) -> Result<(), Error> {
        decide(&env, &account, Status::Approved, Status::Suspended, Some(reason.clone()), &note_hash)?;
        Suspended { account, reason, note_hash }.publish(&env);
        Ok(())
    }

    /// The foundation removes its own application, in any status. It can
    /// apply again later, which starts a new review in `Pending`.
    pub fn withdraw(env: Env, account: Address) -> Result<(), Error> {
        account.require_auth();
        let a = load(&env, &account).ok_or(Error::NotFound)?;
        env.storage().persistent().remove(&DataKey::Application(account.clone()));
        extend_instance(&env);
        Withdrawn { account, name: a.name, website: a.website }.publish(&env);
        Ok(())
    }

    /// Step 1 of the admin rotation, signed by the current admin. A new
    /// proposal replaces the previous one; nothing changes until it is accepted.
    pub fn propose_admin(env: Env, new_admin: Address) {
        let current = admin(&env);
        current.require_auth();
        env.storage().instance().set(&DataKey::PendingAdmin, &new_admin);
        extend_instance(&env);
        AdminProposed { admin: current, proposed: new_admin }.publish(&env);
    }

    /// Step 2 of the admin rotation, signed by the proposed admin.
    pub fn accept_admin(env: Env) -> Result<(), Error> {
        let new_admin: Address =
            env.storage().instance().get(&DataKey::PendingAdmin).ok_or(Error::NoPendingAdmin)?;
        new_admin.require_auth();
        let previous = admin(&env);
        env.storage().instance().set(&DataKey::Admin, &new_admin);
        env.storage().instance().remove(&DataKey::PendingAdmin);
        extend_instance(&env);
        AdminAccepted { admin: new_admin, previous }.publish(&env);
        Ok(())
    }

    pub fn get(env: Env, account: Address) -> Option<Application> {
        load(&env, &account)
    }

    pub fn admin(env: Env) -> Address {
        admin(&env)
    }

    pub fn pending_admin(env: Env) -> Option<Address> {
        env.storage().instance().get(&DataKey::PendingAdmin)
    }
}

#[cfg(test)]
mod test;
