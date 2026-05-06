# ─────────────────────────────────────────────────────────────────────────────
# infra/variables.tf
# ─────────────────────────────────────────────────────────────────────────────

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
  description = "URI de la imagen Docker (se sobreescribe en el pipeline CI/CD)"
  type        = string
  # Ejemplo: us-central1-docker.pkg.dev/<project>/agente-ingenieria/app:latest
}

variable "bq_dataset" {
  description = "Dataset de BigQuery que contiene el catálogo de suministros"
  type        = string
  default     = "suministros"
}

variable "max_instances" {
  description = "Máximo de instancias Cloud Run (limita costos)"
  type        = number
  default     = 3
}

variable "cpu" {
  description = "CPU asignada por instancia"
  type        = string
  default     = "1"
}

variable "memory" {
  description = "Memoria por instancia"
  type        = string
  default     = "512Mi"
}
