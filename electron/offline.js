document.getElementById("retry").addEventListener("click", () => {
  window.desktopApp.retryConnection().catch((error) => {
    console.error("Unable to retry the hosted site:", error);
  });
});

const desktopApp = window.desktopApp;
const maximizeButton = document.getElementById("maximize");

function updateMaximizeButton(isMaximized) {
  maximizeButton.textContent = isMaximized ? "▣" : "□";
  maximizeButton.setAttribute("aria-label", isMaximized ? "Restore window" : "Maximize window");
  maximizeButton.title = isMaximized ? "Restore" : "Maximize";
}

document.getElementById("minimize").addEventListener("click", () => {
  desktopApp.minimize().catch((error) => {
    console.error("Unable to minimize the desktop window:", error);
  });
});
maximizeButton.addEventListener("click", () => {
  desktopApp.toggleMaximize().catch((error) => {
    console.error("Unable to maximize the desktop window:", error);
  });
});
document.getElementById("close").addEventListener("click", () => {
  desktopApp.close().catch((error) => {
    console.error("Unable to hide the desktop window:", error);
  });
});

desktopApp.onMaximizedChange(updateMaximizeButton);
desktopApp.isMaximized().then(updateMaximizeButton).catch((error) => {
  console.error("Unable to read desktop window state:", error);
});
