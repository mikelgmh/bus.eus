import { ref } from "vue";

let deferredPrompt: any = null;
let promptCaptured = false;

export function usePwaInstall() {
    const showInstructions = ref(false);

    if (!promptCaptured && typeof window !== "undefined") {
        promptCaptured = true;
        window.addEventListener("beforeinstallprompt", (e) => {
            e.preventDefault();
            deferredPrompt = e;
        });
    }

    function isInstalled(): boolean {
        if (typeof window === "undefined") return true;
        return window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
    }

    async function install(): Promise<boolean> {
        if (!deferredPrompt) return false;
        deferredPrompt.prompt();
        const result = await deferredPrompt.userChoice;
        if (result.outcome === "accepted") {
            deferredPrompt = null;
            return true;
        }
        deferredPrompt = null;
        return false;
    }

    function canInstall(): boolean {
        return !!deferredPrompt;
    }

    return {
        showInstructions,
        isInstalled,
        install,
        canInstall,
    };
}
