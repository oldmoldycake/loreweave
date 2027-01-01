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

{{- define "loreweave.image" -}}
{{- $tag := .Values.image.tag | default .Chart.AppVersion -}}
{{- printf "%s:%s" .Values.image.repository $tag -}}
{{- end -}}

{{- define "loreweave.databaseUrl" -}}
{{- if .Values.postgres.enabled -}}
postgresql+asyncpg://{{ .Values.postgres.username }}:{{ required "postgres.password is required when postgres.enabled (or use secrets.existingSecret)" .Values.postgres.password }}@{{ include "loreweave.fullname" . }}-postgres:5432/{{ .Values.postgres.database }}
{{- else -}}
{{ required "externalDatabase.url is required when postgres.enabled=false" .Values.externalDatabase.url }}
{{- end -}}
{{- end }}

{{- define "loreweave.s3Endpoint" -}}
{{- if .Values.storage.enabled -}}
http://{{ include "loreweave.fullname" . }}-storage:9000
{{- else -}}
{{ required "externalS3.endpointUrl is required when storage.enabled=false" .Values.externalS3.endpointUrl }}
{{- end -}}
{{- end }}

{{- define "loreweave.s3Bucket" -}}
{{- if .Values.storage.enabled }}{{ .Values.storage.bucket }}{{ else }}{{ .Values.externalS3.bucket }}{{ end -}}
{{- end }}

{{- define "loreweave.s3Region" -}}
{{- if .Values.storage.enabled }}{{ .Values.storage.region }}{{ else }}{{ .Values.externalS3.region }}{{ end -}}
{{- end }}

{{- define "loreweave.redisUrl" -}}
{{- if .Values.redis.enabled -}}
redis://{{ include "loreweave.fullname" . }}-redis:6379/0
{{- else -}}
{{ required "externalRedis.url is required when redis.enabled=false" .Values.externalRedis.url }}
{{- end -}}
{{- end }}

{{/* The in-cluster Redis gets a password even if none is set. It's derived,
because one the chart made up would be another with every render. An external
Redis may have none, and would then refuse a login. */}}
{{- define "loreweave.redisPassword" -}}
{{- if .Values.secrets.redisPassword -}}
{{ .Values.secrets.redisPassword }}
{{- else if .Values.redis.enabled -}}
{{ printf "redis:%s" (toString .Values.secrets.secretKey) | sha256sum }}
{{- end -}}
{{- end }}

{{/* Goes on every pod that uses the Redis password: pods read it when they
start, and a changed annotation restarts them. Annotations aren't secret, so the
hash relies on secretKey being random, as the README has it. */}}
{{- define "loreweave.redisPasswordChecksum" -}}
{{- if not .Values.secrets.existingSecret -}}
checksum/redis-password: {{ printf "%s:%s" (toString .Values.secrets.secretKey) (include "loreweave.redisPassword" .) | sha256sum }}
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
