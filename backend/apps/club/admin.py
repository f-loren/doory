from django.contrib import admin
from unfold.admin import ModelAdmin

from .models import ClubTemplate


@admin.register(ClubTemplate)
class ClubTemplateAdmin(ModelAdmin):
    """The templates shared with the club; private ones are their author's business."""

    list_display = ("title", "created_by", "is_removed", "updated_at")
    list_filter = ("is_removed",)
    search_fields = ("title", "created_by__email")
    list_select_related = ("created_by",)
    fields = ("title", "is_removed", "created_by", "created_at", "updated_at")
    readonly_fields = ("created_by", "created_at", "updated_at")

    def get_queryset(self, request):
        return super().get_queryset(request).filter(is_private=False).defer("document")

    def save_model(self, request, obj, form, change):
        # Not `save()`, which would date the content: only the title and whether it is removed change here.
        ClubTemplate.objects.filter(pk=obj.pk).update(title=obj.title, is_removed=obj.is_removed)

    def has_add_permission(self, request):
        return False
