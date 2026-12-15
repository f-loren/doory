from django.conf import settings
from django.db.models.signals import post_save
from django.dispatch import receiver

from .defaults import give_default_kit_safely


@receiver(post_save, sender=settings.AUTH_USER_MODEL, dispatch_uid="brand.default_kit_for_new_users")
def default_kit_for_new_users(sender, instance, created: bool, raw: bool = False, **kwargs) -> None:
    if created and not raw:
        give_default_kit_safely(instance)
