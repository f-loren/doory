import uuid

from django.conf import settings
from django.db import models
from django.db.models import Q, QuerySet

from apps.core.models import BaseModel


def thumbnail_path(instance, filename):
    # A new name for every picture: browsers keep the old address for weeks, and object storage overwrites.
    return f"club/thumbs/{instance.id}-{uuid.uuid4().hex[:10]}.webp"


class ClubTemplate(BaseModel):
    """A design a member saved to start from: for every member, or for its author only.

    Kept apart from `gallery.Template`, the public catalogue that ships with Doory and that staff edit.
    `updated_at` says when the content last changed: hiding and restoring leave it alone.
    """

    title = models.CharField(max_length=200)
    document = models.JSONField(default=dict)
    width = models.PositiveIntegerField()
    height = models.PositiveIntegerField()
    page_count = models.PositiveSmallIntegerField(default=1)
    preset = models.CharField(max_length=64, blank=True)
    thumbnail = models.ImageField(upload_to=thumbnail_path, blank=True)
    is_private = models.BooleanField(default=False)
    is_removed = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="club_templates"
    )

    class Meta:
        ordering = ["-updated_at"]

    def __str__(self):
        return self.title

    @classmethod
    def visible_to(cls, user) -> QuerySet["ClubTemplate"]:
        return cls.objects.filter(Q(is_private=False) | Q(created_by=user)).select_related("created_by")


class TemplateOrigin(models.Model):
    """The template a design was made from or last saved to, and the version of it the design has seen."""

    design = models.OneToOneField(
        "designs.Design", primary_key=True, on_delete=models.CASCADE, related_name="club_origin"
    )
    template = models.ForeignKey(ClubTemplate, on_delete=models.CASCADE, related_name="+")
    seen_at = models.DateTimeField()

    def __str__(self):
        return f"{self.design_id} from {self.template_id}"
