from django.urls import path

from .views import ClubSaveExportView, ImageDownloadView, ImageExportView, ImageOptimizeView, PdfExportView

urlpatterns = [
    path("exports/pdf/", PdfExportView.as_view(), name="export-pdf"),
    path("exports/optimize/", ImageOptimizeView.as_view(), name="export-optimize"),
    path("exports/club-save/", ClubSaveExportView.as_view(), name="export-club-save"),
    path("designs/<uuid:pk>/export/image/", ImageExportView.as_view(), name="export-image"),
    path("exports/image/<str:token>/", ImageDownloadView.as_view(), name="export-image-download"),
]
