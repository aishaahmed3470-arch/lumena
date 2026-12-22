use super::*;
use soroban_sdk::testutils::{Address as _, Ledger as _};
use soroban_sdk::{token::StellarAssetClient, Env};

struct Ctx {
    env: Env,
    client: PaymasterClient<'static>,
    token: Address,
    sponsor: Address,
    user: Address,
    target: Address,
    func: Symbol,
}

/// Paymaster with epoch length 100, a funded sponsor and an allowlisted target.
fn setup(deposit: i128) -> Ctx {
    let env = Env::default();
    env.mock_all_auths();
    let contract_id = env.register_contract(None, Paymaster);
    let client = PaymasterClient::new(&env, &contract_id);
    let owner = Address::generate(&env);
    let token = env
        .register_stellar_asset_contract_v2(Address::generate(&env))
        .address();
    client.initialize(&owner, &100);

    let sponsor = Address::generate(&env);
    let user = Address::generate(&env);
    let target = Address::generate(&env);
    let func = Symbol::new(&env, "run");
    StellarAssetClient::new(&env, &token).mint(&sponsor, &deposit);
    client.deposit(&sponsor, &token, &deposit);
    client.set_allowed_target(&sponsor, &target, &func);

    Ctx { env, client, token, sponsor, user, target, func }
}

fn sponsor(c: &Ctx, fee: i128) -> Result<i128, PaymasterError> {
    match c
        .client
        .try_sponsor_invocation(&c.sponsor, &c.user, &c.target, &c.func, &c.token, &fee)
    {
        Ok(Ok(v)) => Ok(v),
        Err(Ok(e)) => Err(e),
        _ => panic!("unexpected host error"),
    }
}

#[test]
fn initialize_twice_fails() {
    let c = setup(1_000);
    let res = c.client.try_initialize(&Address::generate(&c.env), &10);
    assert_eq!(res, Err(Ok(PaymasterError::AlreadyInitialized)));
}

#[test]
fn deposit_funds_sponsor_and_rejects_non_positive() {
    let c = setup(1_000);
    assert_eq!(c.client.deposit_balance(&c.sponsor, &c.token), 1_000);
    assert_eq!(
        c.client.try_deposit(&c.sponsor, &c.token, &0),
        Err(Ok(PaymasterError::InvalidAmount))
    );
}

#[test]
fn sponsorship_debits_deposit_and_tracks_spend() {
    let c = setup(1_000);
    assert_eq!(sponsor(&c, 300), Ok(300));
    assert_eq!(c.client.deposit_balance(&c.sponsor, &c.token), 700);
    assert_eq!(c.client.spent_this_epoch(&c.user, &c.token), 300);
}

#[test]
fn non_allowlisted_target_is_rejected() {
    let c = setup(1_000);
    c.client.remove_allowed_target(&c.sponsor, &c.target, &c.func);
    assert!(!c.client.is_allowed_target(&c.sponsor, &c.target, &c.func));
    assert_eq!(sponsor(&c, 10), Err(PaymasterError::TargetNotAllowed));
}

#[test]
fn insufficient_deposit_and_invalid_fee_are_rejected() {
    let c = setup(100);
    assert_eq!(sponsor(&c, 101), Err(PaymasterError::InsufficientDeposit));
    assert_eq!(sponsor(&c, 0), Err(PaymasterError::InvalidAmount));
}

#[test]
fn per_user_cap_is_enforced_at_boundary() {
    let c = setup(1_000);
    c.client.set_spend_limit(&c.user, &c.token, &500);
    assert_eq!(sponsor(&c, 500), Ok(500));
    assert_eq!(sponsor(&c, 1), Err(PaymasterError::SpendLimitExceeded));
    // A different user is unaffected by the first user's cap.
    let other = Address::generate(&c.env);
    assert_eq!(c.client.spend_limit(&other, &c.token), DEFAULT_SPEND_LIMIT);
}

#[test]
fn epoch_rollover_resets_user_spend() {
    let c = setup(1_000);
    c.client.set_spend_limit(&c.user, &c.token, &400);
    c.env.ledger().set_sequence_number(199); // epoch 1
    assert_eq!(c.client.current_epoch(), 1);
    assert_eq!(sponsor(&c, 400), Ok(400));
    assert_eq!(sponsor(&c, 1), Err(PaymasterError::SpendLimitExceeded));

    c.env.ledger().set_sequence_number(200); // epoch 2
    assert_eq!(c.client.current_epoch(), 2);
    assert_eq!(c.client.spent_this_epoch(&c.user, &c.token), 0);
    assert_eq!(sponsor(&c, 400), Ok(400));
    assert_eq!(c.client.deposit_balance(&c.sponsor, &c.token), 200);
}

#[test]
fn accounting_after_refund_withdrawal() {
    let c = setup(1_000);
    let token = soroban_sdk::token::Client::new(&c.env, &c.token);
    sponsor(&c, 250).unwrap();
    // Sponsor reclaims the unused remainder.
    assert_eq!(c.client.withdraw(&c.sponsor, &c.token, &750), 0);
    assert_eq!(c.client.deposit_balance(&c.sponsor, &c.token), 0);
    assert_eq!(token.balance(&c.sponsor), 750);
    assert_eq!(
        c.client.try_withdraw(&c.sponsor, &c.token, &1),
        Err(Ok(PaymasterError::InsufficientDeposit))
    );
    assert_eq!(sponsor(&c, 1), Err(PaymasterError::InsufficientDeposit));
}

#[test]
fn invalid_limits_are_rejected() {
    let c = setup(1);
    assert_eq!(
        c.client.try_set_spend_limit(&c.user, &c.token, &-1),
        Err(Ok(PaymasterError::InvalidLimit))
    );
    assert_eq!(
        c.client.try_set_default_limit(&0),
        Err(Ok(PaymasterError::InvalidDefaultLimit))
    );
    c.client.set_default_limit(&42);
    assert_eq!(c.client.default_limit(), 42);
}

#[test]
#[should_panic]
fn sponsorship_without_sponsor_auth_fails() {
    let c = setup(1_000);
    c.env.mock_auths(&[]);
    c.client
        .sponsor_invocation(&c.sponsor, &c.user, &c.target, &c.func, &c.token, &10);
}

#[test]
#[should_panic]
fn unauthorized_owner_call_fails() {
    let c = setup(1_000);
    c.env.mock_auths(&[]);
    c.client.set_allowed_target(&c.sponsor, &c.target, &c.func);
}
