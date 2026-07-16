{{- define "loreweave.fullname" -}}
{{- if .Values.fullnameOverride }}{{ .Values.fullnameOverride | trunc 63 | trimSuffix "-" }}
{{- else if contains .Chart.Name .Release.Name }}{{ .Release.Name | trunc 63 | trimSuffix "-" }}
{{- else }}{{ printf "%s-%s" .Release.Name .Chart.Name | trunc 63 | trimSuffix "-" }}
{{- end }}
{{- end }}

{{- define "loreweave.labels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end }}

{{- define "loreweave.selectorLabels" -}}
app.kubernetes.io/name: {{ .Chart.Name }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}

{{- define "loreweave.secretName" -}}
{{- .Values.secrets.existingSecret | default (printf "%s" (include "loreweave.fullname" .)) -}}
{{- end }}

{{- define "loreweave.backendImage" -}}
{{ .Values.image.backend.repository }}:{{ .Values.image.backend.tag | default .Chart.AppVersion }}
{{- end }}

{{- define "loreweave.frontendImage" -}}
{{ .Values.image.frontend.repository }}:{{ .Values.image.frontend.tag | default .Chart.AppVersion }}
{{- end }}

{{- define "loreweave.databaseUrl" -}}
{{- if .Values.postgres.enabled -}}
postgresql+asyncpg://{{ .Values.postgres.username }}:{{ required "postgres.password is required when postgres.enabled (or use secrets.existingSecret)" .Values.postgres.password }}@{{ include "loreweave.fullname" . }}-postgres:5432/{{ .Values.postgres.database }}
{{- else -}}
{{ required "externalDatabase.url is required when postgres.enabled=false" .Values.externalDatabase.url }}
{{- end -}}
{{- end }}

{{- define "loreweave.s3Endpoint" -}}
{{- if .Values.minio.enabled -}}
http://{{ include "loreweave.fullname" . }}-minio:9000
{{- else -}}
{{ required "externalS3.endpointUrl is required when minio.enabled=false" .Values.externalS3.endpointUrl }}
{{- end -}}
{{- end }}

{{- define "loreweave.s3Bucket" -}}
{{- if .Values.minio.enabled }}{{ .Values.minio.bucket }}{{ else }}{{ .Values.externalS3.bucket }}{{ end -}}
{{- end }}

{{- define "loreweave.s3Region" -}}
{{- if .Values.minio.enabled }}{{ .Values.minio.region }}{{ else }}{{ .Values.externalS3.region }}{{ end -}}
{{- end }}

{{- define "loreweave.redisUrl" -}}
{{- if .Values.redis.enabled -}}
redis://{{ include "loreweave.fullname" . }}-redis:6379/0
{{- else -}}
{{ required "externalRedis.url is required when redis.enabled=false" .Values.externalRedis.url }}
{{- end -}}
{{- end }}

{{/* Shared env plumbing for backend, worker and the migration job. */}}
{{- define "loreweave.appEnvFrom" -}}
envFrom:
  - configMapRef:
      name: {{ include "loreweave.fullname" . }}
  - secretRef:
      name: {{ include "loreweave.secretName" . }}
{{- end }}
