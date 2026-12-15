from django.apps import AppConfig


class BrandConfig(AppConfig):
    name = "apps.brand"
    label = "brand"

    def ready(self):
        from . import signals  # noqa: F401
