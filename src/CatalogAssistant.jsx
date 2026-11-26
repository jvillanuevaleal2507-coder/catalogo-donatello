import { useEffect, useRef, useState } from "react";
import "./CatalogAssistant.css";
import { buildHandoffLink, isProductFollowup } from "./chatHandoff.js";

const ENDPOINT = String(import.meta.env.VITE_SUPABASE_URL || "").replace(/\/$/, "") +
  "/functions/v1/donatello-catalog-assistant";
const QUICK = ["Sillones", "Lámparas", "Mesas", "Ubicación", "Horario"];

function formatPrice(value) {
  return new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 0, maximumFractionDigits: 2 })
    .format(Number(value) || 0);
}

export default function CatalogAssistant({ selectedProduct = null }) {
  const [opened, setOpened] = useState(false);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [messages, setMessages] = useState([
    { id: "welcome", role: "bot", text: "¡Hola! 👋 Soy el asistente de Donatello. Te ayudo a encontrar muebles, consultar precios del catálogo y conocer nuestra ubicación y horario. ¿Qué estás buscando?", products: [] },
  ]);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const callRef = useRef(null);
  const lastMatchedProductRef = useRef(null);

  useEffect(() => {
    if (!opened) return undefined;
    inputRef.current?.focus();
    const onKeyDown = (event) => {
      if (event.key === "Escape") setOpened(false);
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [opened]);

  useEffect(() => {
    if (!opened || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages, opened, busy]);

  // El botón de favoritos es externo a React y debe ceder espacio al panel de chat.
  useEffect(() => {
    document.body.classList.toggle("donatello-chat-open", opened);
    return () => document.body.classList.remove("donatello-chat-open");
  }, [opened]);

  useEffect(() => () => callRef.current?.abort(), []);

  async function send(text) {
    const value = text.trim();
    if (!value || busy) return;
    setInput("");
    setOpened(true);
    setBusy(true);
    const productContext = isProductFollowup(value)
      ? (selectedProduct || lastMatchedProductRef.current)
      : null;
    const handoffLink = buildHandoffLink({ question: value, product: productContext });
    setMessages((existing) => [...existing, { id: "q-" + Date.now(), role: "user", text: value, products: [] }]);
    const controller = new AbortController();
    callRef.current = controller;
    try {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: value }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok && response.status !== 429) throw new Error("Respuesta no disponible");
      const matches = Array.isArray(data.products) ? data.products.slice(0, 4) : [];
      if (matches.length === 1) lastMatchedProductRef.current = matches[0];
      if (matches.length > 1) lastMatchedProductRef.current = null;
      setMessages((existing) => [...existing, {
        id: "a-" + Date.now(),
        role: "bot",
        text: String(data.reply || "Por ahora no pude consultar los productos. Escríbenos por WhatsApp."),
        products: matches,
        handoff: data.handoff === true,
        handoffUrl: data.handoff === true ? handoffLink : "",
      }]);
    } catch (error) {
      if (error?.name !== "AbortError") {
        setMessages((existing) => [...existing, {
          id: "e-" + Date.now(), role: "bot",
          text: "No pude consultar el catálogo en este momento. Podemos ayudarte por WhatsApp.",
          products: [],
          handoff: true,
          handoffUrl: handoffLink,
        }]);
      }
    } finally {
      callRef.current = null;
      setBusy(false);
    }
  }

  return (
    <div className={"dchat-root" + (opened ? " dchat-opened" : "")}>
      {!opened && (
        <button className="dchat-launch" type="button" onClick={() => setOpened(true)}
          aria-label="Chatea con nosotros — asistente de Donatello">
          <span className="dchat-launch-symbol" aria-hidden="true" style={{ display: "inline-flex", flexShrink: 0 }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/></svg></span>
          <span className="dchat-launch-label-desktop">Chatea con nosotros</span>
          <span className="dchat-launch-label-mobile">Chatea con nosotros</span>
        </button>
      )}
      {opened && (
        <section className="dchat-panel" role="dialog" aria-label="Asistente del catálogo Donatello">
          <header className="dchat-header">
            <div className="dchat-avatar" aria-hidden="true">D</div>
            <div className="dchat-heading">
              <strong>Asistente Donatello</strong>
              <span>Productos y precios del catálogo</span>
            </div>
            <button className="dchat-close" type="button" onClick={() => setOpened(false)}
              aria-label="Cerrar asistente">×</button>
          </header>
          <div className="dchat-messages" ref={listRef} aria-live="polite" aria-relevant="additions">
            {messages.map((item) => (
              <div key={item.id} className={"dchat-message dchat-" + item.role}>
                <p>{item.text}</p>
                {item.handoff && item.handoffUrl && (
                  <div className="dchat-handoff">
                    <a className="dchat-human-btn" href={item.handoffUrl} target="_blank" rel="noopener noreferrer">
                      Hablar con Donatello <span aria-hidden="true">↗</span>
                    </a>
                    <small>Se abrirá WhatsApp con tu consulta. Tú decides si la envías.</small>
                  </div>
                )}
                {item.products?.length > 0 && (
                  <div className="dchat-products">
                    {item.products.map((product) => (
                      <a className="dchat-product" href={product.url}
                        key={product.id} aria-label={"Ver " + product.name + " en el catálogo"}>
                        <span className="dchat-product-name">{product.name}</span>
                        <span className="dchat-product-meta">{formatPrice(product.price)} <span aria-hidden="true">↗</span></span>
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {busy && <div className="dchat-message dchat-bot dchat-thinking">Buscando en el catálogo…</div>}
          </div>
          <div className="dchat-quick" aria-label="Consultas rápidas">
            {QUICK.map((text) => (
              <button key={text} type="button" disabled={busy} onClick={() => send(text)}>{text}</button>
            ))}
          </div>
          <form className="dchat-compose" onSubmit={(event) => { event.preventDefault(); send(input); }}>
            <label className="dchat-sr" htmlFor="dchat-input">Escribe tu pregunta</label>
            <input id="dchat-input" ref={inputRef} maxLength={300} value={input}
              disabled={busy} onChange={(event) => setInput(event.target.value)}
              placeholder="Ej. ¿Tienen mecedoras?" autoComplete="off" />
            <button type="submit" disabled={busy || !input.trim()} aria-label="Enviar pregunta">➤</button>
          </form>
          <a className="dchat-whatsapp"
            href={buildHandoffLink({
              question: [...messages].reverse().find((item) => item.role === "user")?.text || "",
              product: isProductFollowup([...messages].reverse().find((item) => item.role === "user")?.text || "")
                ? (selectedProduct || lastMatchedProductRef.current)
                : null,
            })}
            target="_blank" rel="noopener noreferrer">
            ¿Prefieres atención personal? Escríbenos por WhatsApp
          </a>
          <p className="dchat-footnote">Precios y existencia sujetos a confirmación. No compartas datos personales en este chat.</p>
        </section>
      )}
    </div>
  );
}
