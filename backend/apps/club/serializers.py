from rest_framework import serializers

from apps.designs.models import Design
from apps.designs.serializers import DocumentField, TitleField

from .models import ClubTemplate

SOURCES = ("design", "document", "template")


class ClubTemplateSerializer(serializers.ModelSerializer):
    thumbnail_url = serializers.SerializerMethodField()
    author = serializers.SerializerMethodField()
    mine = serializers.SerializerMethodField()

    class Meta:
        model = ClubTemplate
        fields = [
            "id",
            "title",
            "width",
            "height",
            "page_count",
            "preset",
            "thumbnail_url",
            "is_private",
            "is_removed",
            "author",
            "mine",
            "updated_at",
        ]
        read_only_fields = fields

    def get_thumbnail_url(self, obj: ClubTemplate) -> str | None:
        return obj.thumbnail.url if obj.thumbnail else None

    def get_author(self, obj: ClubTemplate) -> str:
        """Empty once the member's account is gone."""
        return obj.created_by.name if obj.created_by else ""

    def get_mine(self, obj: ClubTemplate) -> bool:
        return obj.created_by_id == self.context["request"].user.id


class ClubTemplateDetailSerializer(ClubTemplateSerializer):
    document = DocumentField(read_only=True)

    class Meta(ClubTemplateSerializer.Meta):
        fields = [*ClubTemplateSerializer.Meta.fields, "document"]
        read_only_fields = fields


class OwnDesignField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return Design.objects.filter(owner=self.context["request"].user, trashed_at__isnull=True)


class VisibleTemplateField(serializers.PrimaryKeyRelatedField):
    def get_queryset(self):
        return ClubTemplate.visible_to(self.context["request"].user)


class ClubTemplateCreateSerializer(serializers.Serializer):
    """A template made from one of the member's designs, from a document, or from another template."""

    title = TitleField()
    is_private = serializers.BooleanField(default=False)
    design = OwnDesignField(required=False)
    document = DocumentField(required=False)
    template = VisibleTemplateField(required=False)

    def validate(self, attrs):
        given = [attrs.pop(name) for name in SOURCES if name in attrs]
        if len(given) != 1:
            raise serializers.ValidationError("Send one of `design`, `document` or `template`.")
        return {**attrs, "source": given[0]}


class ClubTemplateUpdateSerializer(serializers.Serializer):
    design = OwnDesignField(required=False)
    is_removed = serializers.BooleanField(required=False)
