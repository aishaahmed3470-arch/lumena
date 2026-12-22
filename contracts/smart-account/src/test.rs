use super::*;
use event_schema::EventTopics;
use soroban_sdk::{
    auth::ContractContext,
    testutils::{Address as _, Events as _, MockAuth, MockAuthInvoke},
    token::{Client as TokenClient, StellarAssetClient},
    BytesN, Env, IntoVal, InvokeError, Symbol, TryFromVal,
};

struct Ctx {
    env: Env,
    id: Address,
    client: SmartAccountClient<'static>,
    alice: Address,
    bob: Address,
}

/// Account with alice (weight 1) and bob (weight 2), threshold 2.
fn setup() -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(SmartAccount, ());
    let client = SmartAccountClient::new(&env, &id);
    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let signers = signer_map(&env, &[(&alice, 1), (&bob, 2)]);
    client.init(&alice, &signers, &2u32);
    Ctx { env, id, client, alice, bob }
}

fn signer_map(env: &Env, items: &[(&Address, u32)]) -> Map<Address, u32> {
    let mut m = Map::new(env);
    for (a, w) in items {
        m.set((*a).clone(), *w);
    }
    m
}

fn contract_ctx(env: &Env, contract: &Address) -> Vec<Context> {
    Vec::from_array(
        env,
        [Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(env, "run"),
            args: Vec::new(env),
        })],
    )
}

fn check_auth(c: &Ctx, sigs: &[&Address], ctx: &Vec<Context>) -> Result<(), Result<Error, InvokeError>> {
    let mut v: Vec<Address> = Vec::new(&c.env);
    for s in sigs {
        v.push_back((*s).clone());
    }
    let payload = BytesN::from_array(&c.env, &[7u8; 32]);
    c.env
        .try_invoke_contract_check_auth::<Error>(&c.id, &payload, v.into_val(&c.env), ctx)
}

// ---- init ----

#[test]
fn init_stores_signers_and_emits_event() {
    let c = setup();
    assert_eq!(c.client.threshold(), 2);
    let s = c.client.signers();
    assert_eq!(s.get(c.alice.clone()), Some(1));
    assert_eq!(s.get(c.bob.clone()), Some(2));

    let (emitter, topics, data) = c.env.events().all().last().unwrap();
    assert_eq!(emitter, c.id);
    assert_eq!(
        EventTopics::parse(&c.env, &topics),
        Some(EventTopics {
            contract: Symbol::new(&c.env, "smart_account"),
            action: Symbol::new(&c.env, "init"),
            wallet: c.id.clone(),
        })
    );
    let payload: (u32, u32) = <(u32, u32)>::try_from_val(&c.env, &data).unwrap();
    assert_eq!(payload, (2, 2));
}

#[test]
fn init_twice_fails() {
    let c = setup();
    let s = signer_map(&c.env, &[(&c.alice, 1)]);
    assert_eq!(
        c.client.try_init(&c.alice, &s, &1),
        Err(Ok(Error::AlreadyInitialized))
    );
}

#[test]
fn init_rejects_bad_config() {
    let env = Env::default();
    env.mock_all_auths();
    let client = SmartAccountClient::new(&env, &env.register(SmartAccount, ()));
    let a = Address::generate(&env);
    let outsider = Address::generate(&env);

    let ok = signer_map(&env, &[(&a, 1)]);
    assert_eq!(client.try_init(&outsider, &ok, &1), Err(Ok(Error::UnknownSigner)));
    assert_eq!(client.try_init(&a, &ok, &0), Err(Ok(Error::InvalidThreshold)));
    assert_eq!(client.try_init(&a, &ok, &2), Err(Ok(Error::InvalidThreshold)));
    let zero = signer_map(&env, &[(&a, 0)]);
    assert_eq!(client.try_init(&a, &zero, &1), Err(Ok(Error::InvalidWeight)));
}

#[test]
#[should_panic]
fn init_without_owner_auth_fails() {
    let env = Env::default();
    let id = env.register(SmartAccount, ());
    let client = SmartAccountClient::new(&env, &id);
    let a = Address::generate(&env);
    let s = signer_map(&env, &[(&a, 1)]);
    client.init(&a, &s, &1);
}

#[test]
#[should_panic]
fn init_with_other_address_auth_fails() {
    let env = Env::default();
    let id = env.register(SmartAccount, ());
    let client = SmartAccountClient::new(&env, &id);
    let a = Address::generate(&env);
    let attacker = Address::generate(&env);
    let s = signer_map(&env, &[(&a, 1)]);
    env.mock_auths(&[MockAuth {
        address: &attacker,
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "init",
            args: (a.clone(), s.clone(), 1u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    client.init(&a, &s, &1);
}

// ---- __check_auth ----

#[test]
fn check_auth_accepts_threshold_weight() {
    let c = setup();
    let ctx = contract_ctx(&c.env, &Address::generate(&c.env));
    assert_eq!(check_auth(&c, &[&c.bob], &ctx), Ok(()));
    assert_eq!(check_auth(&c, &[&c.alice, &c.bob], &ctx), Ok(()));
}

#[test]
fn check_auth_rejects_below_threshold() {
    let c = setup();
    let ctx = contract_ctx(&c.env, &Address::generate(&c.env));
    assert_eq!(check_auth(&c, &[&c.alice], &ctx), Err(Ok(Error::ThresholdNotMet)));
    assert_eq!(check_auth(&c, &[], &ctx), Err(Ok(Error::ThresholdNotMet)));
}

#[test]
fn check_auth_rejects_unknown_signer() {
    let c = setup();
    let ctx = contract_ctx(&c.env, &Address::generate(&c.env));
    let mallory = Address::generate(&c.env);
    assert_eq!(check_auth(&c, &[&mallory], &ctx), Err(Ok(Error::UnknownSigner)));
}

#[test]
fn check_auth_rejects_replayed_signature() {
    let c = setup();
    let ctx = contract_ctx(&c.env, &Address::generate(&c.env));
    // Repeating alice's signature must not double-count her weight.
    assert_eq!(
        check_auth(&c, &[&c.alice, &c.alice], &ctx),
        Err(Ok(Error::DuplicateSigner))
    );
}

#[test]
fn check_auth_fails_when_uninitialized() {
    let env = Env::default();
    env.mock_all_auths();
    let id = env.register(SmartAccount, ());
    let c = Ctx {
        client: SmartAccountClient::new(&env, &id),
        alice: Address::generate(&env),
        bob: Address::generate(&env),
        id,
        env,
    };
    let ctx = contract_ctx(&c.env, &Address::generate(&c.env));
    assert_eq!(check_auth(&c, &[&c.bob], &ctx), Err(Ok(Error::NotInitialized)));
}

#[test]
fn allowlist_restricts_contracts() {
    let c = setup();
    let allowed = Address::generate(&c.env);
    let other = Address::generate(&c.env);
    c.client
        .set_allowed_contracts(&Some(Vec::from_array(&c.env, [allowed.clone()])));
    assert_eq!(c.client.allowed_contracts(), Some(Vec::from_array(&c.env, [allowed.clone()])));

    assert_eq!(check_auth(&c, &[&c.bob], &contract_ctx(&c.env, &allowed)), Ok(()));
    assert_eq!(
        check_auth(&c, &[&c.bob], &contract_ctx(&c.env, &other)),
        Err(Ok(Error::ContractNotAllowed))
    );

    c.client.set_allowed_contracts(&None);
    assert_eq!(c.client.allowed_contracts(), None);
    assert_eq!(check_auth(&c, &[&c.bob], &contract_ctx(&c.env, &other)), Ok(()));
}

#[test]
fn set_allowed_contracts_requires_init() {
    let env = Env::default();
    env.mock_all_auths();
    let client = SmartAccountClient::new(&env, &env.register(SmartAccount, ()));
    assert_eq!(
        client.try_set_allowed_contracts(&None),
        Err(Ok(Error::NotInitialized))
    );
}

// ---- transfer ----

#[test]
fn transfer_moves_funds_and_validates_amount() {
    let c = setup();
    let token = c
        .env
        .register_stellar_asset_contract_v2(Address::generate(&c.env))
        .address();
    StellarAssetClient::new(&c.env, &token).mint(&c.id, &100);
    let to = Address::generate(&c.env);
    let approvers = Vec::from_array(&c.env, [c.bob.clone()]);

    c.client.transfer(&approvers, &token, &to, &60);
    let tc = TokenClient::new(&c.env, &token);
    assert_eq!(tc.balance(&to), 60);
    assert_eq!(tc.balance(&c.id), 40);

    assert_eq!(
        c.client.try_transfer(&approvers, &token, &to, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        c.client.try_transfer(&approvers, &token, &to, &41),
        Err(Ok(Error::InsufficientBalance))
    );
}

#[test]
#[should_panic]
fn transfer_without_account_auth_fails() {
    let c = setup();
    let token = c
        .env
        .register_stellar_asset_contract_v2(Address::generate(&c.env))
        .address();
    StellarAssetClient::new(&c.env, &token).mint(&c.id, &100);
    c.env.mock_auths(&[]);
    c.client.transfer(
        &Vec::from_array(&c.env, [c.bob.clone()]),
        &token,
        &Address::generate(&c.env),
        &10,
    );
}
