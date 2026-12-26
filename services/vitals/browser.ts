// The script that a site loads: <script src="https://vitals.<domain>/vitals.js" defer></script>
// It sends to the host it comes from, and only when the page is really that site: not on a computer, not in a test.
import { ErrorsInstrumentation, initializeFaro, WebVitalsInstrumentation } from "@grafana/faro-web-sdk";

const source = new URL((document.currentScript as HTMLScriptElement).src);
if (source.hostname === `vitals.${location.hostname}`) {
    initializeFaro({
        url: `${source.origin}/collect`,
        app: { name: location.hostname },
        instrumentations: [new ErrorsInstrumentation(), new WebVitalsInstrumentation()],
        // Nothing is written in the browser, and a visit has no identifier.
        sessionTracking: { enabled: false },
        beforeSend: (item) => {
            if (item.type !== "exception" && item.type !== "measurement") return null;
            if (item.type === "exception") (item.payload as { value: string }).value = "";
            const page = item.meta.page;
            if (page?.url) page.url = page.url.replace(/[?#].*$/, "");
            // Only the application, the browser and the address of the page are sent on; what is not there is left out.
            const { app, browser } = item.meta;
            return { ...item, meta: { ...(app && { app }), ...(browser && { browser }), page: page?.url === undefined ? {} : { url: page.url } } };
        },
    });
}
