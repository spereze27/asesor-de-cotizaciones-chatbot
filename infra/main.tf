# ─────────────────────────────────────────────────────────────────────────────
# infra/main.tf
# Infraestructura del Agente de Ingeniería en Google Cloud Platform
#
# Recursos creados:
#   - Cloud Run Service (contenedor del agente)
#   - Service Account para Cloud Run con permisos mínimos
#   - IAM Bindings: BigQuery, Secret Manager, GCS
#   - GCS Bucket para persistencia de sesión Baileys
#   - Secret Manager secrets (GEMINI_API_KEY, WA_NUMBER)
# ─────────────────────────────────────────────────────────────────────────────

terraform {
  required_version = ">= 1.6"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 5.0"
    }
  }

  # Opcional: backend remoto para estado de Terraform en GCS
  # backend "gcs" {
  #   bucket = "<tu-bucket-terraform-state>"
  #   prefix = "agente-ingenieria/state"
  # }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# ─── Habilitar APIs necesarias ────────────────────────────────────────────────
resource "google_project_service" "apis" {
  for_each = toset([
    "run.googleapis.com",
    "bigquery.googleapis.com",
    "secretmanager.googleapis.com",
    "storage.googleapis.com",
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
  ])
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

# ─── Service Account dedicada para Cloud Run ─────────────────────────────────
resource "google_service_account" "agente_sa" {
  account_id   = "agente-ingenieria-sa"
  display_name = "Agente Ingeniería — Cloud Run SA"
  project      = var.project_id
}

# ─── IAM: BigQuery Data Viewer + Job User ────────────────────────────────────
resource "google_project_iam_member" "bq_viewer" {
  project = var.project_id
  role    = "roles/bigquery.dataViewer"
  member  = "serviceAccount:${google_service_account.agente_sa.email}"
}

resource "google_project_iam_member" "bq_job_user" {
  project = var.project_id
  role    = "roles/bigquery.jobUser"
  member  = "serviceAccount:${google_service_account.agente_sa.email}"
}

# ─── IAM: Secret Manager Accessor ────────────────────────────────────────────
resource "google_project_iam_member" "secret_accessor" {
  project = var.project_id
  role    = "roles/secretmanager.secretAccessor"
  member  = "serviceAccount:${google_service_account.agente_sa.email}"
}

# ─── GCS Bucket para sesión de Baileys ───────────────────────────────────────
resource "google_storage_bucket" "baileys_auth" {
  name          = "${var.project_id}-baileys-auth"
  location      = var.region
  storage_class = "STANDARD"
  force_destroy = false

  versioning {
    enabled = true  # permite recuperar sesión anterior si falla
  }

  lifecycle_rule {
    condition { age = 30 }
    action    { type = "Delete" }
  }

  uniform_bucket_level_access = true
}

# IAM: Cloud Run SA puede leer/escribir el bucket de auth
resource "google_storage_bucket_iam_member" "baileys_auth_rw" {
  bucket = google_storage_bucket.baileys_auth.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.agente_sa.email}"
}

# ─── Secret Manager: GEMINI_API_KEY ──────────────────────────────────────────
# El valor se inyecta desde GitHub Actions; aquí solo se crea el recurso.
resource "google_secret_manager_secret" "gemini_api_key" {
  secret_id = "GEMINI_API_KEY"
  project   = var.project_id

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

# ─── Secret Manager: WA_NUMBER ───────────────────────────────────────────────
resource "google_secret_manager_secret" "wa_number" {
  secret_id = "WA_NUMBER"
  project   = var.project_id

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

# ─── Artifact Registry (opcional: si usas GAR en lugar de GCR) ───────────────
resource "google_artifact_registry_repository" "docker_repo" {
  location      = var.region
  repository_id = "agente-ingenieria"
  format        = "DOCKER"
  project       = var.project_id

  depends_on = [google_project_service.apis]
}

# ─── Cloud Run Service ────────────────────────────────────────────────────────
resource "google_cloud_run_v2_service" "agente" {
  name     = var.service_name
  location = var.region
  project  = var.project_id

  deletion_protection = false

  template {
    service_account = google_service_account.agente_sa.email

    # Configuración de escalado: mínimo 1 para evitar cold start en WhatsApp
    scaling {
      min_instance_count = 1
      max_instance_count = var.max_instances
    }

    # Timeout ampliado para operaciones de BigQuery largas
    timeout = "300s"

    containers {
      image = var.container_image

      # ── Variables de entorno no sensibles ─────────────────────────────────
      env {
        name  = "PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "GCP_LOCATION"
        value = var.region
      }
      env {
        name  = "BQ_DATASET"
        value = var.bq_dataset
      }
      env {
        name  = "GCS_AUTH_BUCKET"
        value = google_storage_bucket.baileys_auth.name
      }
      env {
        name  = "NODE_ENV"
        value = "production"
      }

      # ── Secretos desde Secret Manager ──────────────────────────────────────
      env {
        name = "GEMINI_API_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.gemini_api_key.secret_id
            version = "latest"
          }
        }
      }
      env {
        name = "WA_NUMBER"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.wa_number.secret_id
            version = "latest"
          }
        }
      }

      # ── Recursos ───────────────────────────────────────────────────────────
      resources {
        limits = {
          cpu    = var.cpu
          memory = var.memory
        }
        cpu_idle          = false   # CPU siempre activa (requerido para Baileys keepalive)
        startup_cpu_boost = true
      }

      # ── Puertos ────────────────────────────────────────────────────────────
      ports {
        name           = "http1"
        container_port = 8080
      }

      # ── Liveness probe ─────────────────────────────────────────────────────
      liveness_probe {
        http_get {
          path = "/health"
          port = 8080
        }
        initial_delay_seconds = 60
        period_seconds        = 30
        failure_threshold     = 3
      }
    }
  }

  # Política de tráfico: todo al último deployment
  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

  depends_on = [
    google_project_service.apis,
    google_project_iam_member.bq_viewer,
    google_project_iam_member.bq_job_user,
    google_project_iam_member.secret_accessor,
  ]
}

# ─── Permitir acceso público al endpoint HTTP (healthcheck de Cloud Run) ───────
resource "google_cloud_run_v2_service_iam_member" "public_access" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.agente.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ─── Outputs ──────────────────────────────────────────────────────────────────
output "service_url" {
  description = "URL pública del servicio Cloud Run"
  value       = google_cloud_run_v2_service.agente.uri
}

output "service_account_email" {
  description = "Email de la Service Account de Cloud Run"
  value       = google_service_account.agente_sa.email
}

output "baileys_auth_bucket" {
  description = "Nombre del bucket GCS para sesión de Baileys"
  value       = google_storage_bucket.baileys_auth.name
}
