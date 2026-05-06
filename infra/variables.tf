# ═══════════════════════════════════════════════════════════════════════════════
# infra/variables.tf
#
# Solo variables de infraestructura.
# Los secretos (GEMINI_API_KEY, WA_PHONE_NUMBER_ID) NO son variables de Terraform
# — viven en GitHub Secrets y el pipeline los inyecta en cada deploy.
# ═══════════════════════════════════════════════════════════════════════════════

variable "project_id" {
  description = "Google Cloud Project ID"
  type        = string
}

variable "region" {
  description = "Región de despliegue GCP"
  type        = string
  default     = "us-central1"
}

variable "service_name" {
  description = "Nombre del servicio Cloud Run"
  type        = string
  default     = "agente-ingenieria"
}

variable "container_image" {
  description = <<-EOT
    URI de la imagen Docker para el primer terraform apply.
    Después de esto, el pipeline de CI/CD actualiza la imagen en cada commit.
    Puedes usar cualquier imagen válida como placeholder inicial:
    Ejemplo: "us-docker.pkg.dev/cloudrun/container/hello"
  EOT
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "bq_dataset" {
  description = "Dataset de BigQuery con el catálogo de suministros"
  type        = string
  default     = "suministros"
}

variable "max_instances" {
  description = "Máximo de instancias Cloud Run"
  type        = number
  default     = 3
}

variable "cpu" {
  description = "CPU por instancia"
  type        = string
  default     = "1"
}

variable "memory" {
  description = "Memoria por instancia"
  type        = string
  default     = "512Mi"
}
