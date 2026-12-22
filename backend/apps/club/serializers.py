from rest_framework import serializers

from apps.designs.models import Design
from apps.designs.serializers import DocumentField, TitleField

from .models import ClubTemplate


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
    """A template made from one of the member's designs, from a document, or from another template.

    The editor sends its design and the document on screen, maybe newer than what the design has stored.
    """

    title = TitleField()
    is_private = serializers.BooleanField(default=False)
    design = OwnDesignField(required=False)
    document = DocumentField(required=False)
    template = VisibleTemplateField(required=False)

    def validate(self, attrs):
        if ("template" in attrs) == ("design" in attrs or "document" in attrs):
            raise serializers.ValidationError("Send `design`, `document` or both, or else `template`.")
        return attrs


class ClubTemplateUpdateSerializer(serializers.Serializer):
    design = OwnDesignField(required=False)
    document = DocumentField(required=False)
    is_removed = serializers.BooleanField(required=False)

    def validate(self, attrs):
        if "document" in attrs and "design" not in attrs:
            raise serializers.ValidationError("Send the `design` the `document` belongs to.")
        return attrs
