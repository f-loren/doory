from django.apps import AppConfig


class ClubConfig(AppConfig):
    name = "apps.club"
    label = "club"

    def ready(self):
        from . import signals  # noqa: F401
