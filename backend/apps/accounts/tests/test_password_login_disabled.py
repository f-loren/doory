"""PASSWORD_LOGIN_ENABLED=false: the email and password endpoints refuse, whatever the caller sends."""

from __future__ import annotations

import pytest
from django.core import mail

from apps.accounts.models import OidcIdentity, User

from .conftest import (
    LOGIN,
    ME,
    NEW_PASSWORD,
    PASSWORD,
    PASSWORD_CHANGE,
    PASSWORD_RESET,
    PASSWORD_RESET_CONFIRM,
    REGISTER,
)

pytestmark = pytest.mark.django_db


@pytest.fixture(autouse=True)
def password_login_off(settings):
    settings.PASSWORD_LOGIN_ENABLED = False


def refused(res):
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "password_login_disabled"


def test_login_is_refused_even_with_the_right_password(client, user):
    refused(client.post(LOGIN, {"email": user.email, "password": PASSWORD}, format="json"))
    assert client.get(ME).json()["user"] is None


def test_register_is_refused(client):
    refused(client.post(REGISTER, {"email": "new@example.com", "password": PASSWORD}, format="json"))
    assert not User.objects.exists()
    assert not mail.outbox


def test_password_reset_request_is_refused_and_sends_nothing(client, user):
    refused(client.post(PASSWORD_RESET, {"email": user.email}, format="json"))
    assert not mail.outbox


def test_password_reset_confirm_is_refused(client, user):
    payload = {"uid": "x", "token": "y", "new_password": NEW_PASSWORD}
    refused(client.post(PASSWORD_RESET_CONFIRM, payload, format="json"))


def test_password_change_is_refused_for_a_signed_in_user(client, user):
    client.force_login(user)
    payload = {"old_password": PASSWORD, "new_password": NEW_PASSWORD}
    refused(client.post(PASSWORD_CHANGE, payload, format="json"))
    user.refresh_from_db()
    assert user.check_password(PASSWORD)


# The password no longer signs anyone in, so it is no proof of who they are, and no way back in.


def test_deleting_the_account_asks_for_the_email_not_a_password(client, user):
    client.force_login(user)
    assert client.delete(ME, {"password": PASSWORD}, format="json").status_code == 400
    assert User.objects.filter(pk=user.pk).exists()
    assert client.delete(ME, {"confirm_email": user.email}, format="json").status_code == 204
    assert not User.objects.filter(pk=user.pk).exists()


def test_an_api_token_is_confirmed_with_the_email(client, user):
    client.force_login(user)
    body = {"name": "Claude", "scopes": ["designs:read"], "expires_in_days": 30}
    assert (
        client.post("/api/v1/auth/tokens/", {**body, "password": PASSWORD}, format="json").status_code == 400
    )
    assert (
        client.post("/api/v1/auth/tokens/", {**body, "confirm_email": user.email}, format="json").status_code
        == 201
    )


def test_sso_cannot_be_disconnected_when_it_is_the_only_way_in(client, user):
    OidcIdentity.objects.create(user=user, issuer="https://idp.example.com", subject="sub-1")
    client.force_login(user)  # has a password, which no longer signs in
    res = client.delete("/api/v1/auth/oidc/connection/")
    assert res.json()["error"]["code"] == "last_sign_in_method"
    assert OidcIdentity.objects.filter(user=user).exists()
