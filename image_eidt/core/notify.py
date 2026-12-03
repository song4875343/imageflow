"""Windows toast notification helper."""

import subprocess
import threading


def notify_windows(title, message):
    def _run():
        t = str(title).strip() or "ImageFlow"
        m = str(message).strip() or ""
        try:
            from winotify import Notification  # type: ignore[import-not-found]

            toast = Notification(app_id="ImageFlow", title=t, msg=m, duration="short")
            toast.show()
            return
        except Exception:
            pass
        try:
            from plyer import notification as plyer_notification  # type: ignore[import-not-found]

            plyer_notification.notify(
                title=t, message=m, app_name="ImageFlow", timeout=5
            )
            return
        except Exception:
            pass
        try:
            esc = lambda s: s.replace("'", "''").replace("\r", " ").replace("\n", " ")
            ps = (
                "[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null;"
                f"$t=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02);"
                f"$n=$t.GetElementsByTagName('text');"
                f"$n.Item(0).AppendChild($t.CreateTextNode('{esc(t)}'))|Out-Null;"
                f"$n.Item(1).AppendChild($t.CreateTextNode('{esc(m)}'))|Out-Null;"
                f"$v=[Windows.UI.Notifications.ToastNotification]::new($t);"
                f"[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('ImageFlow').Show($v)"
            )
            if hasattr(subprocess, "CREATE_NO_WINDOW"):
                subprocess.Popen(
                    [
                        "powershell",
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-Command",
                        ps,
                    ],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    creationflags=subprocess.CREATE_NO_WINDOW,  # type: ignore[attr-defined]
                )
            else:
                subprocess.Popen(
                    [
                        "powershell",
                        "-NoProfile",
                        "-ExecutionPolicy",
                        "Bypass",
                        "-Command",
                        ps,
                    ],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
        except Exception:
            pass

    try:
        threading.Thread(target=_run, daemon=True).start()
    except Exception:
        pass
