use super::*;
use event_schema::EventTopics;
use soroban_sdk::{
    testutils::{Address as _, Events as _, Ledger as _},
    Env, Symbol, Vec,
};

fn setup() -> (Env, SessionKeysContractClient<'static>, Address, Address) {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_000);
    let contract_id = env.register(SessionKeysContract, ());
    let client = SessionKeysContractClient::new(&env, &contract_id);
    let owner = Address::generate(&env);
    (env, client, owner, contract_id)
}

fn allowed(env: &Env, target: &Address) -> (Vec<Address>, Vec<Symbol>) {
    let mut contracts = Vec::new(env);
    contracts.push_back(target.clone());
    let mut methods = Vec::new(env);
    methods.push_back(Symbol::new(env, "transfer"));
    (contracts, methods)
}

fn last_event(env: &Env) -> (Address, EventTopics) {
    let (emitter, topics, _) = env.events().all().last().unwrap();
    (emitter, EventTopics::parse(env, &topics).unwrap())
}

#[test]
fn register_emits_event() {
    let (env, client, owner, contract_id) = setup();
    let session_key = Address::generate(&env);
    let target = Address::generate(&env);
    let (contracts, methods) = allowed(&env, &target);

    client.initialize(&3_600u64);
    client.register_session_key(
        &owner,
        &session_key,
        &2_000u64,
        &contracts,
        &methods,
        &1_000i128,
    );

    let (emitter, topics) = last_event(&env);
    assert_eq!(emitter, contract_id);
    assert_eq!(topics.contract, Symbol::new(&env, "session_keys"));
    assert_eq!(topics.action, Symbol::new(&env, "register"));
    assert_eq!(topics.wallet, owner);
}

#[test]
fn revoke_emits_event() {
    let (env, client, owner, contract_id) = setup();
    let session_key = Address::generate(&env);
    let target = Address::generate(&env);
    let (contracts, methods) = allowed(&env, &target);

    client.initialize(&3_600u64);
    client.register_session_key(
        &owner,
        &session_key,
        &2_000u64,
        &contracts,
        &methods,
        &1_000i128,
    );
    client.revoke_session_key(&owner, &session_key);

    let (emitter, topics) = last_event(&env);
    assert_eq!(emitter, contract_id);
    assert_eq!(topics.contract, Symbol::new(&env, "session_keys"));
    assert_eq!(topics.action, Symbol::new(&env, "revoke"));
    assert_eq!(topics.wallet, owner);
}

#[test]
#[should_panic]
fn over_long_expiry_is_rejected() {
    let (env, client, owner, _contract_id) = setup();
    let session_key = Address::generate(&env);
    let target = Address::generate(&env);
    let (contracts, methods) = allowed(&env, &target);

    client.initialize(&3_600u64);
    // now (1_000) + max_ttl (3_600) = 4_600.
    client.register_session_key(
        &owner,
        &session_key,
        &4_601u64,
        &contracts,
        &methods,
        &1_000i128,
    );
}

#[test]
fn validate_failure_emits_event() {
    let (env, client, owner, contract_id) = setup();
    let session_key = Address::generate(&env);
    let target = Address::generate(&env);
    let unlisted = Address::generate(&env);
    let method = Symbol::new(&env, "transfer");
    let (contracts, methods) = allowed(&env, &target);

    client.initialize(&3_600u64);
    client.register_session_key(
        &owner,
        &session_key,
        &2_000u64,
        &contracts,
        &methods,
        &1_000i128,
    );

    assert!(!client.validate_session_call(&session_key, &unlisted, &method, &100i128));

    let (emitter, topics) = last_event(&env);
    assert_eq!(emitter, contract_id);
    assert_eq!(topics.contract, Symbol::new(&env, "session_keys"));
    assert_eq!(topics.action, Symbol::new(&env, "validate_failure"));
    assert_eq!(topics.wallet, session_key);
}

#[test]
fn valid_call_does_not_emit_failure_event() {
    let (env, client, owner, _contract_id) = setup();
    let session_key = Address::generate(&env);
    let target = Address::generate(&env);
    let method = Symbol::new(&env, "transfer");
    let (contracts, methods) = allowed(&env, &target);

    client.initialize(&3_600u64);
    client.register_session_key(
        &owner,
        &session_key,
        &2_000u64,
        &contracts,
        &methods,
        &1_000i128,
    );

    assert!(client.validate_session_call(&session_key, &target, &method, &100i128));

    let (_, topics) = last_event(&env);
    assert_eq!(topics.action, Symbol::new(&env, "register"));
}

fn register(env: &Env, client: &SessionKeysContractClient, owner: &Address) -> (Address, Address, Symbol) {
    let session_key = Address::generate(env);
    let target = Address::generate(env);
    let (contracts, methods) = allowed(env, &target);
    client.initialize(&3_600u64);
    client.register_session_key(owner, &session_key, &2_000u64, &contracts, &methods, &1_000i128);
    (session_key, target, Symbol::new(env, "transfer"))
}

#[test]
fn version_is_reported() {
    let (_env, client, _owner, _id) = setup();
    assert_eq!(client.version(), CONTRACT_VERSION);
}

/// Regression: validate_session_call previously always returned false.
#[test]
fn regression_valid_call_returns_true() {
    let (env, client, owner, _id) = setup();
    let (key, target, method) = register(&env, &client, &owner);
    assert!(client.validate_session_call(&key, &target, &method, &1i128));
}

#[test]
fn disallowed_method_and_contract_rejected() {
    let (env, client, owner, _id) = setup();
    let (key, target, method) = register(&env, &client, &owner);
    let other = Address::generate(&env);
    assert!(!client.validate_session_call(&key, &target, &Symbol::new(&env, "burn"), &1i128));
    assert!(!client.validate_session_call(&key, &other, &method, &1i128));
}

#[test]
fn unknown_session_key_rejected() {
    let (env, client, owner, _id) = setup();
    let (_key, target, method) = register(&env, &client, &owner);
    assert!(!client.validate_session_call(&Address::generate(&env), &target, &method, &1i128));
}

#[test]
fn expiry_follows_ledger_time() {
    let (env, client, owner, _id) = setup();
    let (key, target, method) = register(&env, &client, &owner);
    env.ledger().set_timestamp(2_000); // exactly valid_until: still valid
    assert!(client.validate_session_call(&key, &target, &method, &1i128));
    env.ledger().set_timestamp(2_001);
    assert!(!client.validate_session_call(&key, &target, &method, &1i128));
}

#[test]
fn spend_cap_enforced_cumulatively() {
    let (env, client, owner, _id) = setup();
    let (key, target, method) = register(&env, &client, &owner);
    assert!(client.validate_session_call(&key, &target, &method, &600i128));
    assert!(client.validate_session_call(&key, &target, &method, &400i128)); // exactly the cap
    assert!(!client.validate_session_call(&key, &target, &method, &1i128));
}

#[test]
fn over_cap_call_does_not_consume_quota() {
    let (env, client, owner, _id) = setup();
    let (key, target, method) = register(&env, &client, &owner);
    assert!(!client.validate_session_call(&key, &target, &method, &1_001i128));
    assert!(client.validate_session_call(&key, &target, &method, &1_000i128));
}

#[test]
fn revoked_key_is_rejected() {
    let (env, client, owner, _id) = setup();
    let (key, target, method) = register(&env, &client, &owner);
    client.revoke_session_key(&owner, &key);
    assert!(!client.validate_session_call(&key, &target, &method, &1i128));
}

#[test]
#[should_panic]
fn revoke_unknown_key_panics() {
    let (env, client, owner, _id) = setup();
    client.revoke_session_key(&owner, &Address::generate(&env));
}

#[test]
#[should_panic]
fn duplicate_registration_panics() {
    let (env, client, owner, _id) = setup();
    let (key, target, _method) = register(&env, &client, &owner);
    let (contracts, methods) = allowed(&env, &target);
    client.register_session_key(&owner, &key, &2_000u64, &contracts, &methods, &1i128);
}

#[test]
#[should_panic]
fn double_initialize_panics() {
    let (_env, client, _owner, _id) = setup();
    client.initialize(&1u64);
    client.initialize(&1u64);
}

#[test]
#[should_panic]
fn register_without_owner_auth_fails() {
    let (env, client, owner, _id) = setup();
    let target = Address::generate(&env);
    let (contracts, methods) = allowed(&env, &target);
    client.initialize(&3_600u64);
    env.mock_auths(&[]);
    client.register_session_key(&owner, &Address::generate(&env), &2_000u64, &contracts, &methods, &1i128);
}
