from django.urls import path

from . import views

urlpatterns = [
    path("club-templates/", views.ClubTemplateListView.as_view(), name="club-template-list"),
    path("club-templates/origin/", views.ClubTemplateOriginView.as_view(), name="club-template-origin"),
    path("club-templates/<uuid:pk>/", views.ClubTemplateDetailView.as_view(), name="club-template-detail"),
    path("club-templates/<uuid:pk>/use/", views.ClubTemplateUseView.as_view(), name="club-template-use"),
    path(
        "club-templates/<uuid:pk>/thumbnail/",
        views.ClubTemplateThumbnailView.as_view(),
        name="club-template-thumbnail",
    ),
]
