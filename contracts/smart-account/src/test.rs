use super::*;
use event_schema::EventTopics;
use soroban_sdk::{
    testutils::{Address as _, Events as _},
    Env, Symbol, TryFromVal,
};

#[test]
fn init_emits_standard_event_once() {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register(SmartAccount, ());
    let client = SmartAccountClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let mut signers = Map::new(&env);
    signers.set(alice, 1u32);
    signers.set(bob, 2u32);

    client.init(&signers, &2u32);

    let events = env.events().all();
    assert_eq!(events.len(), 1);

    let (emitter, topics, data) = events.last().unwrap();
    assert_eq!(emitter, contract_id);
    assert_eq!(
        EventTopics::parse(&env, &topics),
        Some(EventTopics {
            contract: Symbol::new(&env, "smart_account"),
            action: Symbol::new(&env, "init"),
            wallet: contract_id.clone(),
        })
    );

    // Payload is [signer count, threshold].
    let payload: Vec<u32> = Vec::try_from_val(&env, &data).unwrap();
    assert_eq!(payload.get(0), Some(2u32));
    assert_eq!(payload.get(1), Some(2u32));
}

#[test]
#[should_panic]
fn init_without_signer_auth_fails() {
    let env = Env::default();
    let contract_id = env.register(SmartAccount, ());
    let client = SmartAccountClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let mut signers = Map::new(&env);
    signers.set(alice, 1u32);
    signers.set(bob, 2u32);

    // No auth provided at all: init must fail.
    env.mock_auths(&[]);
    client.init(&signers, &2u32);
}

#[test]
#[should_panic]
fn init_with_non_signer_auth_fails() {
    let env = Env::default();
    let contract_id = env.register(SmartAccount, ());
    let client = SmartAccountClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let attacker = Address::generate(&env);
    let mut signers = Map::new(&env);
    signers.set(alice, 1u32);
    signers.set(bob, 2u32);

    // Auth from an address that is not in the signer set must not satisfy init.
    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &attacker,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &contract_id,
            fn_name: "init",
            args: (signers.clone(), 2u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    client.init(&signers, &2u32);
}

#[test]
fn front_run_init_is_rejected_and_legit_init_succeeds() {
    let env = Env::default();
    let contract_id = env.register(SmartAccount, ());
    let client = SmartAccountClient::new(&env, &contract_id);

    let alice = Address::generate(&env);
    let bob = Address::generate(&env);
    let attacker = Address::generate(&env);

    // Attacker tries to front-run init with their own signer set.
    let mut attacker_signers = Map::new(&env);
    attacker_signers.set(attacker.clone(), 1u32);

    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &attacker,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &contract_id,
            fn_name: "init",
            args: (attacker_signers.clone(), 1u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    let attacker_result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        client.init(&attacker_signers, &1u32);
    }));
    assert!(attacker_result.is_err(), "attacker init must be rejected");

    // Legitimate deployer initializes with real signers and their auth.
    let mut signers = Map::new(&env);
    signers.set(alice.clone(), 1u32);
    signers.set(bob.clone(), 2u32);

    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &alice,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &contract_id,
            fn_name: "init",
            args: (signers.clone(), 2u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);
    client.init(&signers, &2u32);

    // Signer set is the legitimate one, not the attacker's.
    let stored = client.get_signers();
    assert_eq!(stored.len(), 2);
    assert_eq!(stored.get(alice), Some(1u32));
    assert_eq!(stored.get(bob), Some(2u32));
    assert_eq!(stored.get(attacker), None);
}