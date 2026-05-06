# ═══════════════════════════════════════════════════════════════════════════════
# infra/main.tf
#
# Responsabilidad de Terraform: SOLO infraestructura base.
#   ✅ Habilitar APIs
#   ✅ Service Account de runtime + IAM bindings
#   ✅ Bucket GCS para sesión Baileys
#   ✅ Repositorio Artifact Registry
#   ✅ Servicio Cloud Run (primera creación / estructura)
#
#   ❌ NO gestiona secretos — esos viven en GitHub Secrets
#   ❌ NO inyecta valores de env vars sensibles — eso lo hace el pipeline CI/CD
#
# USO:
#   cd infra
#   terraform init
#   terraform apply -var="project_id=tu-project-id" -var="container_image=us-central1-docker.pkg.dev/..."
#
# NOTA: El pipeline de GitHub Actions (deploy.yml) es quien actualiza
# la imagen y las variables de entorno en cada commit. Terraform gestiona
# la estructura; el pipeline gestiona el contenido dinámico.
# ═══════════════════════════════════════════════════════════════════════════════

terraform {
  required_version = ">= 1.6"
  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 5.0"
    }
  }
}

provider "google" {
  project = var.project_id
  region  = var.region
}

# ─── APIs ─────────────────────────────────────────────────────────────────────
resource "google_project_service" "apis" {
  for_each = toset([
    "run.googleapis.com",
    "bigquery.googleapis.com",
    "storage.googleapis.com",
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
  ])
  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

# ─── Service Account de runtime ───────────────────────────────────────────────
# Esta SA la usa Cloud Run en producción para acceder a BigQuery y GCS.
# Es distinta a la SA de deploy (github-deployer, creada manualmente).
resource "google_service_account" "runtime_sa" {
  account_id   = "agente-ingenieria-sa"
  display_name = "Agente Ingeniería — Runtime SA"
  project      = var.project_id
}

resource "google_project_iam_member" "bq_data_viewer" {
  project = var.project_id
  role    = "roles/bigquery.dataViewer"
  member  = "serviceAccount:${google_service_account.runtime_sa.email}"
}

resource "google_project_iam_member" "bq_job_user" {
  project = var.project_id
  role    = "roles/bigquery.jobUser"
  member  = "serviceAccount:${google_service_account.runtime_sa.email}"
}

resource "google_project_iam_member" "gcs_object_admin" {
  project = var.project_id
  role    = "roles/storage.objectAdmin"
  member  = "serviceAccount:${google_service_account.runtime_sa.email}"
}

# ─── Bucket GCS para sesión de Baileys ────────────────────────────────────────
resource "google_storage_bucket" "baileys_auth" {
  name          = "${var.project_id}-baileys-auth"
  location      = var.region
  storage_class = "STANDARD"
  force_destroy = false

  uniform_bucket_level_access = true

  versioning {
    enabled = true
  }

  lifecycle_rule {
    condition { age = 30 }
    action    { type = "Delete" }
  }

  depends_on = [google_project_service.apis]
}

# ─── Artifact Registry ────────────────────────────────────────────────────────
resource "google_artifact_registry_repository" "docker_repo" {
  location      = var.region
  repository_id = "agente-ingenieria"
  format        = "DOCKER"
  project       = var.project_id
  description   = "Imágenes Docker del Agente de Ingeniería"

  depends_on = [google_project_service.apis]
}

# ─── Cloud Run ────────────────────────────────────────────────────────────────
# Terraform crea el servicio la primera vez con placeholders de env vars.
# El pipeline de CI/CD (deploy.yml) actualiza la imagen y las env vars
# en cada commit — incluyendo los secretos reales desde GitHub Secrets.
#
# Esto evita el huevo-y-la-gallina: Terraform no necesita los secretos
# para crear la infraestructura base.
resource "google_cloud_run_v2_service" "agente" {
  name     = var.service_name
  location = var.region
  project  = var.project_id

  deletion_protection = false

  template {
    service_account = google_service_account.runtime_sa.email

    scaling {
      min_instance_count = 1
      max_instance_count = var.max_instances
    }

    timeout = "300s"

    containers {
      image = var.container_image

      # Variables no sensibles — Terraform las gestiona directamente
      env { name = "NODE_ENV";      value = "production" }
      env { name = "PROJECT_ID";    value = var.project_id }
      env { name = "GCP_LOCATION";  value = var.region }
      env { name = "BQ_DATASET";    value = var.bq_dataset }
      env { name = "AUTH_DIR";      value = "/tmp/baileys_auth" }
      env { name = "GCS_AUTH_BUCKET"; value = google_storage_bucket.baileys_auth.name }

      # Variables sensibles — se inyectan con valores placeholder aquí.
      # El pipeline de CI/CD las sobreescribe con los valores reales en cada deploy
      # usando --set-env-vars con los valores de GitHub Secrets.
      env { name = "GEMINI_API_KEY";     value = "PLACEHOLDER_REEMPLAZADO_POR_CICD" }
      env { name = "WA_PHONE_NUMBER_ID"; value = "PLACEHOLDER_REEMPLAZADO_POR_CICD" }

      resources {
        limits = {
          cpu    = var.cpu
          memory = var.memory
        }
        cpu_idle          = false
        startup_cpu_boost = true
      }

      ports {
        name           = "http1"
        container_port = 8080
      }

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

  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

  depends_on = [
    google_project_service.apis,
    google_project_iam_member.bq_data_viewer,
    google_project_iam_member.bq_job_user,
    google_project_iam_member.gcs_object_admin,
  ]
}

# Acceso público al healthcheck de Cloud Run
resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.agente.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}

# ─── Outputs ──────────────────────────────────────────────────────────────────
output "service_url" {
  description = "URL del servicio Cloud Run"
  value       = google_cloud_run_v2_service.agente.uri
}

output "runtime_sa_email" {
  description = "Email de la Service Account de runtime"
  value       = google_service_account.runtime_sa.email
}

output "baileys_bucket_name" {
  description = "Bucket GCS para sesión Baileys"
  value       = google_storage_bucket.baileys_auth.name
}

output "artifact_registry_repo" {
  description = "URI del repositorio Artifact Registry"
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/agente-ingenieria"
}
