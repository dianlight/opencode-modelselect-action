# Deprecated

Superseded on 2026-11-13 by `status-push-via-service-host`.

The host now exposes `serviceHost['status.set']` and `panels.emit` (OpenChamber
2.7.2), so the push path is implemented through the service-host contract rather
than the connection-event sketch in this change.
