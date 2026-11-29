self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = {};
  }

  event.waitUntil(
    self.registration.showNotification(data.title || "SendIt!", {
      body: data.body || "Abre SendIt! para comprobar tus dispositivos.",
      icon: "/icon.svg",
      badge: "/icon.svg",
      tag: "sendit-incoming",
      data: { url: "/", fromDeviceId: data.fromDeviceId },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const client = clients.find((item) => "focus" in item);
      if (client) {
        return client.focus();
      }
      return self.clients.openWindow(event.notification.data?.url || "/");
    })
  );
});
