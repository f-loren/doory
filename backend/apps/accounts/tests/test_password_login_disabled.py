"""PASSWORD_LOGIN_ENABLED=false: the email and password endpoints refuse, whatever the caller sends."""

from __future__ import annotations

import pytest
from django.core import mail

from apps.accounts.models import User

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
