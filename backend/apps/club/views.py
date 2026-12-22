from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.http import Http404
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import serializers, status
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.assets.uploads import reject_oversize_request
from apps.designs.parsers import DesignJSONParser
from apps.designs.serializers import DesignSummarySerializer
from apps.designs.services import THUMBNAIL_MAX_BYTES

from . import services
from .models import ClubTemplate, TemplateOrigin
from .serializers import (
    ClubTemplateCreateSerializer,
    ClubTemplateDetailSerializer,
    ClubTemplateSerializer,
    ClubTemplateUpdateSerializer,
)

TAGS = ["club"]


class ClubView(APIView):
    """Any signed-in member may change or remove a club template; a private one exists for its author only."""

    permission_classes = [IsAuthenticated]
    parser_classes = [DesignJSONParser]

    def initial(self, request, *args, **kwargs):
        super().initial(request, *args, **kwargs)
        if not settings.CLUB_EXPORT_ENABLED:
            raise Http404

    def reply(self, template: ClubTemplate, status: int = 200) -> Response:
        return Response(ClubTemplateSerializer(template, context={"request": self.request}).data, status)

    def body(self, serializer_class) -> dict:
        body = serializer_class(data=self.request.data, context={"request": self.request})
        body.is_valid(raise_exception=True)
        return body.validated_data


class ClubTemplateListView(ClubView):
    @extend_schema(responses=ClubTemplateSerializer(many=True), tags=TAGS)
    def get(self, request):
        """Every template the member can see, removed ones included, last changed first."""
        # shortcut: not paginated, add pages once a club has several hundred templates.
        templates = ClubTemplate.visible_to(request.user).defer("document")
        return Response(ClubTemplateSerializer(templates, many=True, context={"request": request}).data)

    @extend_schema(request=ClubTemplateCreateSerializer, responses={201: ClubTemplateSerializer}, tags=TAGS)
    def post(self, request):
        template = services.create_template(request.user, **self.body(ClubTemplateCreateSerializer))
        return self.reply(template, status.HTTP_201_CREATED)


class ClubTemplateDetailView(ClubView):
    @extend_schema(responses=ClubTemplateDetailSerializer, tags=TAGS)
    def get(self, request, pk: UUID):
        template = get_object_or_404(ClubTemplate.visible_to(request.user), pk=pk)
        return Response(ClubTemplateDetailSerializer(template, context={"request": request}).data)

    @extend_schema(request=ClubTemplateUpdateSerializer, responses=ClubTemplateSerializer, tags=TAGS)
    @transaction.atomic
    def patch(self, request, pk: UUID):
        """Replace the content with one of the member's designs, or remove (`is_removed`) and restore it."""
        data = self.body(ClubTemplateUpdateSerializer)
        visible = ClubTemplate.visible_to(request.user).select_for_update(of=("self",))
        template = get_object_or_404(visible, pk=pk)
        if "design" in data:
            services.update_template(template, data["design"], data.get("document"))
        if "is_removed" in data:
            template.is_removed = data["is_removed"]
            ClubTemplate.objects.filter(pk=template.pk).update(is_removed=template.is_removed)
        return self.reply(template)


class ClubTemplateUseView(ClubView):
    @extend_schema(request=None, responses={201: DesignSummarySerializer}, tags=TAGS)
    def post(self, request, pk: UUID):
        template = get_object_or_404(ClubTemplate.visible_to(request.user), pk=pk)
        design = services.use_template(request.user, template)
        return Response(DesignSummarySerializer(design).data, status=status.HTTP_201_CREATED)


class ClubTemplateThumbnailView(ClubView):
    parser_classes = [MultiPartParser]

    @extend_schema(
        request={
            "multipart/form-data": inline_serializer(
                "ClubTemplateThumbnailUpload", {"image": serializers.ImageField()}
            )
        },
        responses=ClubTemplateSerializer,
        tags=TAGS,
    )
    @transaction.atomic
    def put(self, request, pk: UUID):
        visible = ClubTemplate.visible_to(request.user).select_for_update(of=("self",))
        template = get_object_or_404(visible, pk=pk)
        reject_oversize_request(request, THUMBNAIL_MAX_BYTES)
        image = request.data.get("image")
        if image is None or not hasattr(image, "read"):
            raise serializers.ValidationError({"image": ["Upload the thumbnail as the `image` file field."]})
        return self.reply(services.set_thumbnail(template, image))


class ClubTemplateOriginView(ClubView):
    @extend_schema(
        parameters=[OpenApiParameter("design", UUID, required=True)],
        responses={200: ClubTemplateSerializer, 204: None},
        tags=TAGS,
    )
    def get(self, request):
        """The template a design of the member comes from, with `changed`: somebody has updated it since."""
        try:
            design = UUID(request.query_params.get("design", ""))
        except ValueError as exc:
            raise Http404 from exc
        origin = (
            TemplateOrigin.objects.filter(design=design, design__owner=request.user)
            .filter(template__in=ClubTemplate.visible_to(request.user).filter(is_removed=False))
            .select_related("template__created_by")
            .defer("template__document")
            .first()
        )
        if origin is None:
            return Response(status=status.HTTP_204_NO_CONTENT)
        data = ClubTemplateSerializer(origin.template, context={"request": request}).data
        return Response({**data, "changed": origin.template.updated_at > origin.seen_at})
