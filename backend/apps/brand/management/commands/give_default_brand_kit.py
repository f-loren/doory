from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

from apps.brand.defaults import give_default_kit


class Command(BaseCommand):
    help = (
        "Give the kit in BRAND_KIT_FILE to every existing account that does not have it yet "
        "(new accounts get it when they are made). Safe to run again."
    )

    def handle(self, *args, **options):
        if not settings.BRAND_KIT_FILE:
            raise CommandError("BRAND_KIT_FILE is not set.")
        given = 0
        for user in get_user_model().objects.filter(is_active=True).iterator():
            try:
                given += give_default_kit(user) is not None
            except Exception as exc:  # one account's full quota must not stop the others
                self.stderr.write(f"{user.pk}: {exc}")
        self.stdout.write(self.style.SUCCESS(f"Brand kit given to {given} account(s)."))
