from django.conf import settings
from django.db.models.signals import post_delete, pre_delete
from django.dispatch import receiver

from apps.assets.storage import delete_files_on_commit

from .models import ClubTemplate
from .services import delete_unused_files_on_commit


@receiver(pre_delete, sender=settings.AUTH_USER_MODEL, dispatch_uid="club.delete_private_templates")
def delete_private_templates(sender, instance, **kwargs) -> None:
    """What a member shared with the club stays when they leave; what only they could see goes with them."""
    ClubTemplate.objects.filter(created_by=instance, is_private=True).delete()


@receiver(post_delete, sender=ClubTemplate, dispatch_uid="club.delete_files")
def delete_files(sender, instance: ClubTemplate, **kwargs) -> None:
    delete_files_on_commit(instance.thumbnail.storage, [instance.thumbnail.name])
    if instance.is_private:
        delete_unused_files_on_commit(instance.document)
