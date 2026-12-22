use super::*;
use soroban_sdk::{testutils::Address as _, BytesN, Env};

fn setup() -> (Env, MpcVerifierClient<'static>, Address) {
    let env = Env::default();
    env.mock_all_auths();
    let client = MpcVerifierClient::new(&env, &env.register(MpcVerifier, ()));
    let admin = Address::generate(&env);
    (env, client, admin)
}

fn register_two_cosigners(env: &Env, client: &MpcVerifierClient<'_>, admin: &Address) {
    client.register_cosigner(admin, &BytesN::from_array(env, &[1u8; 32]));
    client.register_cosigner(admin, &BytesN::from_array(env, &[2u8; 32]));
}

#[test]
fn threshold_at_cosigner_count_is_allowed() {
    let (env, client, admin) = setup();
    client.initialize(&admin, &1u32, &0u32);
    register_two_cosigners(&env, &client, &admin);

    client.set_threshold(&admin, &2u32);

    assert_eq!(client.threshold(), 2u32);
    assert_eq!(client.cosigner_count(), 2u32);
}

#[test]
#[should_panic]
fn threshold_above_cosigner_count_is_rejected() {
    let (env, client, admin) = setup();
    client.initialize(&admin, &1u32, &0u32);
    client.register_cosigner(&admin, &BytesN::from_array(&env, &[1u8; 32]));

    client.set_threshold(&admin, &2u32);
}

#[test]
#[should_panic]
fn zero_threshold_is_rejected() {
    let (_env, client, admin) = setup();
    client.initialize(&admin, &1u32, &0u32);

    client.set_threshold(&admin, &0u32);
}

#[test]
#[should_panic]
fn initialize_without_admin_auth_fails() {
    let env = Env::default();
    let client = MpcVerifierClient::new(&env, &env.register(MpcVerifier, ()));
    let admin = Address::generate(&env);

    // No auths are mocked, so admin.require_auth() must fail.
    client.initialize(&admin, &1u32, &0u32);
}

#[test]
#[should_panic]
fn initialize_with_other_caller_auth_fails() {
    let env = Env::default();
    let client = MpcVerifierClient::new(&env, &env.register(MpcVerifier, ()));
    let attacker = Address::generate(&env);
    let other = Address::generate(&env);

    // Only `other` authorizes; `attacker` (the proposed admin) does not.
    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &other,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &client.address,
            fn_name: "initialize",
            args: (attacker.clone(), 1u32, 0u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);

    client.initialize(&attacker, &1u32, &0u32);
}

#[test]
fn initialize_with_admin_auth_succeeds() {
    let env = Env::default();
    let client = MpcVerifierClient::new(&env, &env.register(MpcVerifier, ()));
    let admin = Address::generate(&env);

    env.mock_auths(&[soroban_sdk::testutils::MockAuth {
        address: &admin,
        invoke: &soroban_sdk::testutils::MockAuthInvoke {
            contract: &client.address,
            fn_name: "initialize",
            args: (admin.clone(), 1u32, 0u32).into_val(&env),
            sub_invokes: &[],
        },
    }]);

    client.initialize(&admin, &1u32, &0u32);

    assert_eq!(client.admin(), admin);
    assert_eq!(client.threshold(), 1u32);
}