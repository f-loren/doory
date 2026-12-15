import json

import pytest
from django.core.management import call_command

from apps.accounts.models import User
from apps.assets.tests.helpers import SAFE_SVG
from apps.brand.models import BrandKit

SPEC = {
    "name": "Club",
    "colors": [{"name": "Paper", "hex": "#F3F1EA"}, {"name": "Ink", "hex": "#262626"}],
    "fonts": [{"role": "heading", "family": "Jost"}],
    "logos": ["logo.svg"],
}


@pytest.fixture
def kit_file(settings, tmp_path):
    (tmp_path / "logo.svg").write_bytes(SAFE_SVG)
    (tmp_path / "kit.json").write_text(json.dumps(SPEC))
    settings.BRAND_KIT_FILE = str(tmp_path / "kit.json")
    return tmp_path / "kit.json"


@pytest.fixture
def make_user(django_capture_on_commit_callbacks):
    def make(email):
        with django_capture_on_commit_callbacks(execute=True):
            return User.objects.create_user(email=email, password="correct-horse-battery-1")

    return make


@pytest.mark.django_db
class TestNewAccounts:
    def test_nothing_without_the_setting(self, make_user):
        user = make_user("a@example.com")
        assert not BrandKit.objects.filter(owner=user).exists()

    def test_a_new_account_starts_with_the_kit(self, kit_file, make_user):
        user = make_user("a@example.com")
        kit = BrandKit.objects.get(owner=user)
        assert (kit.name, kit.is_default) == ("Club", True)
        assert [c["hex"] for c in kit.colors] == ["#f3f1ea", "#262626"]
        assert kit.fonts == [{"role": "heading", "family": "Jost"}]
        assert [logo.name for logo in kit.logos.all()] == ["logo"]
        assert kit.logos.get().owner == user

    def test_every_account_gets_its_own_logo_files(self, kit_file, make_user):
        a = make_user("a@example.com")
        b = make_user("b@example.com")
        logo_a, logo_b = (BrandKit.objects.get(owner=u).logos.get() for u in (a, b))
        assert logo_a.pk != logo_b.pk and logo_a.file.name != logo_b.file.name

    def test_a_broken_file_does_not_stop_the_account(self, settings, tmp_path, make_user):
        settings.BRAND_KIT_FILE = str(tmp_path / "missing.json")
        user = make_user("a@example.com")
        assert user.pk and not BrandKit.objects.filter(owner=user).exists()


@pytest.mark.django_db
class TestExistingAccounts:
    def test_the_command_gives_it_once_and_keeps_an_existing_default(self, settings, kit_file):
        settings.BRAND_KIT_FILE = ""
        old = User.objects.create_user(email="old@example.com", password="correct-horse-battery-1")
        mine = BrandKit.objects.create(owner=old, name="Mine", is_default=True)
        settings.BRAND_KIT_FILE = str(kit_file)
        call_command("give_default_brand_kit")
        call_command("give_default_brand_kit")
        assert BrandKit.objects.filter(owner=old, name="Club").count() == 1
        assert BrandKit.objects.get(owner=old, name="Club").is_default is False
        mine.refresh_from_db()
        assert mine.is_default is True


@pytest.mark.django_db
def test_a_rolled_back_account_leaves_no_kit_or_logo(kit_file, django_capture_on_commit_callbacks):
    from apps.assets.models import Asset

    with django_capture_on_commit_callbacks(execute=False) as callbacks:
        User.objects.create_user(email="a@example.com", password="correct-horse-battery-1")
    assert len(callbacks) == 1 and not BrandKit.objects.exists() and not Asset.objects.exists()
