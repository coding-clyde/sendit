"use client";

import Image from "next/image";
import { startTransition, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

type KnownDevice = { id: string; name: string };
type ReceivedFile = { name: string; size: number; url: string };
type IncomingFile = { name: string; mimeType: string; size: number; chunks: BlobPart[] };
type SignalMessage = {
  type: string;
  from?: string;
  to?: string;
  status?: string;
  confirmation?: string;
  message?: string;
  transferId?: string;
  targetId?: string;
  packageId?: string;
  packages?: Array<{ id: string; package: OfflinePackage }>;
  payload?: {
    kind?: "offer" | "answer" | "candidate";
    description?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
    package?: OfflinePackage;
    message?: string;
  };
};
type OutgoingTransfer = { id: string; to: string; title: string; text: string; files: File[] };
type OfflineFile = { name: string; mimeType: string; size: number; base64: string };
type OfflinePackage = { transferId: string; from: string; title: string; text: string; files: OfflineFile[] };
type ReceivedHistoryEntry = { id: string; from: string; title: string; text: string; fileNames: string[]; receivedAt: number };
type DeviceKind = "mobile" | "desktop";
type FlightPlane = {
  id: number;
  startX: number;
  startY: number;
  midX: number;
  midY: number;
  targetX: number;
  targetY: number;
  angle: number;
  duration: number;
};

const configuredSignalUrl = process.env.NEXT_PUBLIC_SIGNAL_URL?.trim().replace(/\/$/, "") || "";
const initialIceServers: RTCIceServer[] = [{
  urls: [
    "stun:stun.l.google.com:19302",
    "stun:stun1.l.google.com:19302",
    "stun:global.stun.twilio.com:3478",
  ],
}];
const chunkSize = 16 * 1024;
const largeTransferBytes = 1024 * 1024;

function getSignalHttpUrl() {
  if (configuredSignalUrl) return configuredSignalUrl.replace(/\/signal$/, "");
  return typeof window === "undefined" ? "" : window.location.origin;
}

function getSignalWebSocketUrl() {
  const endpoint = new URL(getSignalHttpUrl());
  endpoint.protocol = endpoint.protocol === "https:" ? "wss:" : "ws:";
  endpoint.pathname = "/signal";
  endpoint.search = "";
  endpoint.hash = "";
  return endpoint.toString();
}

const mobileNameHints = [
  "iphone", "android", "pixel", "galaxy", "xiaomi", "redmi", "poco",
  "oneplus", "phone", "móvil", "movil", "ios", "tablet",
] as const;

function detectDeviceKind(name: string): DeviceKind {
  const normalizedName = name.toLocaleLowerCase();
  return mobileNameHints.some((hint) => normalizedName.includes(hint)) ? "mobile" : "desktop";
}

function DeviceKindIcon({ kind }: { kind: DeviceKind }) {
  if (kind === "mobile") {
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <rect x="7" y="2.5" width="10" height="19" rx="2.2" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10 5h4M11 18.5h2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
    );
  }

  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" stroke="currentColor" strokeWidth="1.6" />
      <path d="M8 20h8M12 16v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

function PaperPlane() {
  return (
    <svg className="flight-plane__svg" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M22 2 11 13" stroke="var(--copper)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M22 2 15 22 11 13 2 9 22 2Z" stroke="var(--copper)" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function AsciiBackground() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;

    const cellWidth = 14;
    const cellHeight = 18;
    const glyphs = "01/\\|_-+*#%@&$<>{}[]:;09AFE";
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0;
    let height = 0;
    let columns = 0;
    let rows = 0;
    let energy = new Float32Array(0);
    let characters: string[] = [];
    let previousPoint: { x: number; y: number } | null = null;
    let frame = 0;
    let animationFrame = 0;
    let running = false;

    const randomGlyph = () => glyphs[Math.floor(Math.random() * glyphs.length)];

    const trailLifetime = 620;
    const maxTrailRadius = 3.8;
    let trail: Array<{ x: number; y: number; born: number }> = [];

    const energize = (x: number, y: number, radius: number, strength: number) => {
      const column = Math.floor(x / cellWidth);
      const row = Math.floor(y / cellHeight);
      const reach = Math.ceil(radius);
      const radiusSquared = radius * radius;
      for (let offsetY = -reach; offsetY <= reach; offsetY += 1) {
        for (let offsetX = -reach; offsetX <= reach; offsetX += 1) {
          const distanceSquared = offsetX * offsetX + offsetY * offsetY;
          if (distanceSquared > radiusSquared) continue;
          const targetColumn = column + offsetX;
          const targetRow = row + offsetY;
          if (targetColumn < 0 || targetColumn >= columns || targetRow < 0 || targetRow >= rows) continue;
          const falloff = 1 - distanceSquared / radiusSquared;
          const index = targetRow * columns + targetColumn;
          energy[index] = Math.max(energy[index], strength * falloff);
        }
      }
    };

    const draw = (animated: boolean) => {
      context.clearRect(0, 0, width, height);
      context.font = "12px monospace";
      context.textBaseline = "middle";

      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const x = column * cellWidth;
          const y = row * cellHeight + cellHeight / 2;
          const index = row * columns + column;
          const cellEnergy = energy[index];
          if (!characters[index]) characters[index] = randomGlyph();
          if (animated && cellEnergy < 0.04 && frame % 4 === 0 && Math.random() < 0.018) characters[index] = randomGlyph();
          if (cellEnergy >= 0.04 && animated && frame % 2 === 0) characters[index] = randomGlyph();

          context.fillStyle = "#181C26";
          context.fillText(characters[index], x, y);
          if (cellEnergy >= 0.015) {
            context.globalAlpha = Math.min(1, cellEnergy);
            context.fillStyle = "#F2F3F5";
            context.fillText(characters[index], x, y);
            context.globalAlpha = 1;
          }
          if (animated) energy[index] *= 0.97;
        }
      }
    };

    const resize = () => {
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = Math.floor(width * pixelRatio);
      canvas.height = Math.floor(height * pixelRatio);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      columns = Math.ceil(width / cellWidth);
      rows = Math.ceil(height / cellHeight);
      energy = new Float32Array(columns * rows);
      characters = Array.from({ length: columns * rows }, randomGlyph);
      if (motionQuery.matches) draw(false);
    };

    const animate = () => {
      if (!running) return;
      frame += 1;
      const now = performance.now();
      trail = trail.filter((point) => now - point.born < trailLifetime);
      for (const point of trail) {
        const age = (now - point.born) / trailLifetime;
        const radius = maxTrailRadius * (1 - age) ** 1.35;
        if (radius < 0.5) continue;
        energize(point.x, point.y, radius, (1 - age) ** 0.9);
      }
      draw(true);
      animationFrame = window.requestAnimationFrame(animate);
    };

    const start = () => {
      if (running) return;
      running = true;
      animationFrame = window.requestAnimationFrame(animate);
    };

    const stop = () => {
      running = false;
      window.cancelAnimationFrame(animationFrame);
    };

    const handlePointerMove = (event: PointerEvent) => {
      const currentPoint = { x: event.clientX, y: event.clientY };
      const now = performance.now();
      if (previousPoint) {
        const distance = Math.hypot(currentPoint.x - previousPoint.x, currentPoint.y - previousPoint.y);
        const steps = Math.max(1, Math.ceil(distance / (cellWidth * 0.45)));
        for (let step = 0; step <= steps; step += 1) {
          const amount = step / steps;
          trail.push({
            x: previousPoint.x + (currentPoint.x - previousPoint.x) * amount,
            y: previousPoint.y + (currentPoint.y - previousPoint.y) * amount,
            born: now,
          });
        }
      } else {
        trail.push({ x: currentPoint.x, y: currentPoint.y, born: now });
      }
      if (trail.length > 900) trail = trail.slice(-900);
      previousPoint = currentPoint;
      if (motionQuery.matches) {
        energize(currentPoint.x, currentPoint.y, maxTrailRadius, 1);
        draw(false);
      }
    };

    const handleMotionChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        stop();
        draw(false);
      } else {
        start();
      }
    };

    resize();
    window.addEventListener("resize", resize);
    window.addEventListener("pointermove", handlePointerMove, { passive: true });
    const handlePointerLeave = () => { previousPoint = null; trail = []; };
    window.addEventListener("pointerleave", handlePointerLeave);
    motionQuery.addEventListener("change", handleMotionChange);
    if (motionQuery.matches) draw(false);
    else start();

    return () => {
      stop();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerleave", handlePointerLeave);
      motionQuery.removeEventListener("change", handleMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} className="ascii-background" aria-hidden="true" />;
}

type DeviceCardProps = {
  device: KnownDevice;
  kind: DeviceKind;
  active: boolean;
  completionImpacted: boolean;
  completionNonce: number;
  onSelect: (id: string) => void;
  onToggleKind: (id: string, currentKind: DeviceKind) => void;
  onRemove: (id: string) => void;
  onRegister: (id: string, element: HTMLElement | null) => void;
};

function DeviceCard({ device, kind, active, completionImpacted, completionNonce, onSelect, onToggleKind, onRemove, onRegister }: DeviceCardProps) {
  const cardRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onRegister(device.id, cardRef.current);
    return () => onRegister(device.id, null);
  }, [device.id, onRegister]);

  return (
    <article
      ref={cardRef}
      className={`device-card ${completionImpacted ? "device-card--shake" : ""}`}
      data-active={active}
    >
      <button
        type="button"
        className="device-card__surface"
        aria-label={`Seleccionar a ${device.name}, @${device.id}`}
        aria-pressed={active}
        onClick={() => onSelect(device.id)}
      >
        <span className="device-card__name">@{device.id}</span>
        <span className="device-card__detail">{device.name}</span>
        <span key={completionNonce} className="device-card__completion-flash" aria-hidden="true" />
      </button>
      <button
        type="button"
        className="device-card__icon"
        aria-label={`Cambiar tipo de ${device.name} a ${kind === "mobile" ? "ordenador" : "móvil"}`}
        title={`Cambiar a ${kind === "mobile" ? "ordenador" : "móvil"}`}
        onClick={(event) => {
          event.stopPropagation();
          onToggleKind(device.id, kind);
        }}
      >
        <DeviceKindIcon kind={kind} />
      </button>
      <button
        type="button"
        className="device-card__remove"
        aria-label={`Eliminar a ${device.name}, @${device.id}`}
        title={`Eliminar a @${device.id}`}
        onClick={(event) => {
          event.stopPropagation();
          onRemove(device.id);
        }}
      >
        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M5 5l14 14M19 5 5 19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
    </article>
  );
}

function fromBase64Url(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export default function Home() {
  const [deviceId, setDeviceId] = useState("");
  const [deviceAlias, setDeviceAlias] = useState("");
  const [devicePin, setDevicePin] = useState("");
  const [identityRevision, setIdentityRevision] = useState(0);
  const [isChangingUsername, setIsChangingUsername] = useState(false);
  const [identityFeedback, setIdentityFeedback] = useState("");
  const [knownDevices, setKnownDevices] = useState<KnownDevice[]>([]);
  const [targetId, setTargetId] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [deviceKindOverrides, setDeviceKindOverrides] = useState<Record<string, DeviceKind>>({});
  const [title, setTitle] = useState("Envío");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [signalStatus, setSignalStatus] = useState("Conectando...");
  const [connectionStatus, setConnectionStatus] = useState("Sin destino o conexión P2P inactiva");
  const [mobileTab, setMobileTab] = useState<"send" | "devices" | "received">("send");
  const appContentRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [transferStatus, setTransferStatus] = useState("");
  const [transferProgress, setTransferProgress] = useState(0);
  const [receivedText, setReceivedText] = useState("");
  const [receivedTitle, setReceivedTitle] = useState("");
  const [receivedFrom, setReceivedFrom] = useState("");
  const [receivedFiles, setReceivedFiles] = useState<ReceivedFile[]>([]);
  const [receivedHistory, setReceivedHistory] = useState<ReceivedHistoryEntry[]>([]);
  const [notificationStatus, setNotificationStatus] = useState("Notificaciones desactivadas");
  const [error, setError] = useState("");
  const [isTransferActive, setIsTransferActive] = useState(false);
  const [isLargeTransfer, setIsLargeTransfer] = useState(false);
  const [flightPlanes, setFlightPlanes] = useState<FlightPlane[]>([]);
  const [completionImpact, setCompletionImpact] = useState<{ deviceId: string; nonce: number } | null>(null);

  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  const deviceCardRefs = useRef<Record<string, HTMLElement | null>>({});
  const knownDevicesRef = useRef<KnownDevice[]>([]);
  const iceServersRef = useRef<RTCIceServer[]>(initialIceServers);
  const iceServersPromiseRef = useRef<Promise<void> | null>(null);
  const flightIdRef = useRef(0);
  const completionNonceRef = useRef(0);
  const flightTimersRef = useRef<number[]>([]);
  const websocketRef = useRef<WebSocket | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const activePeerIdRef = useRef("");
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingTransferRef = useRef<OutgoingTransfer | null>(null);
  const incomingFileRef = useRef<IncomingFile | null>(null);
  const incomingTransferIdRef = useRef("");
  const incomingTransferIgnoredRef = useRef(false);
  const receivedTransferIdsRef = useRef(new Set<string>());
  const incomingMetaRef = useRef<{ from: string; title: string; text: string; fileNames: string[] }>({ from: "", title: "", text: "", fileNames: [] });
  const receivedBytesRef = useRef(0);
  const signalHandlerRef = useRef<(message: SignalMessage) => void>(() => undefined);
  const transferHandlerRef = useRef<(channel: RTCDataChannel) => Promise<void>>(async () => undefined);
  const relayFallbackTimerRef = useRef<number | null>(null);
  const relayFallbackUsedRef = useRef(false);
  const relayFallbackHandlerRef = useRef<(targetId: string) => Promise<void>>(async () => undefined);

  const registerDeviceCard = useCallback((id: string, element: HTMLElement | null) => {
    deviceCardRefs.current[id] = element;
  }, []);

  useEffect(() => {
    knownDevicesRef.current = knownDevices;
  }, [knownDevices]);

  const toggleDeviceKind = useCallback((id: string, currentKind: DeviceKind) => {
    setDeviceKindOverrides((current) => ({
      ...current,
      [id]: currentKind === "mobile" ? "desktop" : "mobile",
    }));
  }, []);

  const removeDevice = useCallback((id: string) => {
    const next = knownDevicesRef.current.filter((device) => device.id !== id);
    knownDevicesRef.current = next;
    setKnownDevices(next);
    localStorage.setItem("sendit-known-devices", JSON.stringify(next));
    setDeviceKindOverrides((current) => {
      if (!(id in current)) return current;
      const nextOverrides = { ...current };
      delete nextOverrides[id];
      return nextOverrides;
    });
    setTargetId((current) => (current === id ? "" : current));
    delete deviceCardRefs.current[id];
  }, []);

  const sendSignal = useCallback((to: string, payload: NonNullable<SignalMessage["payload"]>) => {
    const socket = websocketRef.current;
    if (socket?.readyState !== WebSocket.OPEN) {
      throw new Error("El servidor de señalización no está conectado.");
    }
    socket.send(JSON.stringify({ type: "signal", to, payload }));
  }, []);

  const ensureIceServers = useCallback(async () => {
    if (!iceServersPromiseRef.current) {
      iceServersPromiseRef.current = fetch(`${getSignalHttpUrl()}/api/ice-config`, { cache: "no-store" })
        .then(async (response) => {
          if (!response.ok) throw new Error("ICE configuration unavailable");
          const result = await response.json() as { iceServers?: RTCIceServer[] };
          if (Array.isArray(result.iceServers)) iceServersRef.current = result.iceServers;
        })
        .catch(() => {
          iceServersPromiseRef.current = null;
        });
    }
    await iceServersPromiseRef.current;
  }, []);

  const confirmOutgoingTransfer = useCallback((transferId: string, viaRelay = false) => {
    const pending = pendingTransferRef.current;
    if (!pending || pending.id !== transferId) return;
    pendingTransferRef.current = null;
    relayFallbackUsedRef.current = true;
    if (relayFallbackTimerRef.current) {
      window.clearTimeout(relayFallbackTimerRef.current);
      relayFallbackTimerRef.current = null;
    }
    setIsTransferActive(false);
    setIsLargeTransfer(false);
    setTransferProgress(100);
    setTransferStatus(viaRelay ? "El usuario confirmó la recepción por relay." : "El usuario confirmó la recepción directa.");
  }, []);

  const recordReceivedHistory = useCallback((entry: ReceivedHistoryEntry) => {
    setReceivedHistory((current) => {
      const next = [entry, ...current.filter((item) => item.id !== entry.id)].slice(0, 4);
      localStorage.setItem("sendit-received-history", JSON.stringify(next));
      return next;
    });
  }, []);

  const handleChannelMessage = useCallback((event: MessageEvent) => {
    if (typeof event.data !== "string") {
      const currentFile = incomingFileRef.current;
      if (currentFile) {
        if (incomingTransferIgnoredRef.current || receivedTransferIdsRef.current.has(incomingTransferIdRef.current)) return;
        currentFile.chunks.push(event.data);
        receivedBytesRef.current += event.data.byteLength;
        setTransferProgress(Math.min(100, Math.round((receivedBytesRef.current / currentFile.size) * 100)));
      }
      return;
    }

    try {
      const message = JSON.parse(event.data);
      if (message.type === "transfer-start") {
        incomingTransferIdRef.current = message.transferId || "";
        incomingTransferIgnoredRef.current = Boolean(incomingTransferIdRef.current && receivedTransferIdsRef.current.has(incomingTransferIdRef.current));
        if (incomingTransferIgnoredRef.current) return;
        incomingMetaRef.current = {
          from: message.from || "Usuario desconocido",
          title: message.title || "Envío",
          text: message.text || "",
          fileNames: [],
        };
        setReceivedFrom(incomingMetaRef.current.from);
        setReceivedTitle(message.title || "Envío");
        setReceivedText(message.text || "");
        setReceivedFiles([]);
        setTransferStatus("Recibiendo contenido directamente del otro dispositivo...");
      } else if (message.type === "file-start") {
        incomingMetaRef.current.fileNames.push(message.name);
        incomingFileRef.current = {
          name: message.name,
          mimeType: message.mimeType || "application/octet-stream",
          size: message.size,
          chunks: [],
        };
        receivedBytesRef.current = 0;
        setTransferProgress(0);
      } else if (message.type === "file-end" && incomingFileRef.current) {
        if (incomingTransferIgnoredRef.current || receivedTransferIdsRef.current.has(incomingTransferIdRef.current)) {
          incomingFileRef.current = null;
          return;
        }
        const incoming = incomingFileRef.current;
        const blob = new Blob(incoming.chunks, { type: incoming.mimeType });
        const receivedFile = {
          name: incoming.name,
          size: incoming.size,
          url: URL.createObjectURL(blob),
        };
        setReceivedFiles((current) => [...current, receivedFile]);
        incomingFileRef.current = null;
        setTransferProgress(100);
      } else if (message.type === "transfer-end") {
        if (!incomingTransferIgnoredRef.current && incomingTransferIdRef.current) {
          receivedTransferIdsRef.current.add(incomingTransferIdRef.current);
          recordReceivedHistory({
            id: incomingTransferIdRef.current,
            from: incomingMetaRef.current.from,
            title: incomingMetaRef.current.title,
            text: incomingMetaRef.current.text,
            fileNames: [...incomingMetaRef.current.fileNames],
            receivedAt: Date.now(),
          });
        }
        setTransferProgress(100);
        setTransferStatus("Transferencia recibida. El contenido solo está en este navegador.");
        const channel = channelRef.current;
        if (incomingTransferIdRef.current && channel?.readyState === "open") {
          channel.send(JSON.stringify({ type: "transfer-ack", transferId: incomingTransferIdRef.current }));
        }
        incomingTransferIdRef.current = "";
        incomingTransferIgnoredRef.current = false;
      } else if (message.type === "transfer-ack" && message.transferId) {
        confirmOutgoingTransfer(message.transferId);
      }
    } catch {
      setError("Se recibió un mensaje de transferencia inválido.");
    }
  }, [confirmOutgoingTransfer, recordReceivedHistory]);

  const wireChannel = useCallback((channel: RTCDataChannel) => {
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = 256 * 1024;
    channel.onopen = () => {
      setConnectionStatus("Conectado directamente");
      if (relayFallbackTimerRef.current) {
        window.clearTimeout(relayFallbackTimerRef.current);
        relayFallbackTimerRef.current = null;
      }
      const pendingTransfer = pendingTransferRef.current;
      if (pendingTransfer && pendingTransfer.to === activePeerIdRef.current && !relayFallbackUsedRef.current) {
        void transferHandlerRef.current(channel).catch(() => relayFallbackHandlerRef.current(pendingTransfer.to));
      }
    };
    channel.onclose = () => {
      setConnectionStatus("Conexión cerrada");
      const pending = pendingTransferRef.current;
      if (pending) void relayFallbackHandlerRef.current(pending.to);
    };
    channel.onerror = () => {
      setError("Falló el canal P2P. Cambiando a relay...");
      const pending = pendingTransferRef.current;
      if (pending) void relayFallbackHandlerRef.current(pending.to);
    };
    channel.onmessage = handleChannelMessage;
  }, [handleChannelMessage]);

  const createPeer = useCallback((remoteId: string) => {
    if (peerRef.current && activePeerIdRef.current === remoteId) {
      return peerRef.current;
    }

    channelRef.current?.close();
    peerRef.current?.close();
    pendingCandidatesRef.current = [];
    activePeerIdRef.current = remoteId;

    const peer = new RTCPeerConnection({ iceServers: iceServersRef.current });
    peerRef.current = peer;
    peer.onicecandidate = (event) => {
      if (event.candidate) {
        try {
          sendSignal(remoteId, { kind: "candidate", candidate: event.candidate.toJSON() });
        } catch (caught) {
          setError(caught instanceof Error ? caught.message : "No se pudo enviar la señal ICE.");
        }
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") {
        setConnectionStatus("Conectado directamente");
      } else if (["failed", "disconnected", "closed"].includes(peer.connectionState)) {
        setConnectionStatus("Conexión interrumpida");
        const pending = pendingTransferRef.current;
        if (pending) void relayFallbackHandlerRef.current(pending.to);
      }
    };
    peer.ondatachannel = (event) => {
      channelRef.current = event.channel;
      wireChannel(event.channel);
    };
    return peer;
  }, [sendSignal, wireChannel]);

  const sendTransfer = useCallback(async (channel: RTCDataChannel) => {
    const transfer = pendingTransferRef.current;
    if (!transfer || channel.readyState !== "open") return;

    const totalBytes = transfer.files.reduce((sum, file) => sum + file.size, 0);
    let sentBytes = 0;
    setIsTransferActive(true);
    try {
      channel.send(JSON.stringify({
        type: "transfer-start",
        transferId: transfer.id,
        from: deviceAlias,
        title: transfer.title,
        text: transfer.text,
        totalBytes,
        fileCount: transfer.files.length,
      }));

      for (const file of transfer.files) {
        channel.send(JSON.stringify({
          type: "file-start",
          name: file.name,
          mimeType: file.type,
          size: file.size,
        }));

        for (let offset = 0; offset < file.size; offset += chunkSize) {
          while (channel.bufferedAmount > 1024 * 1024 && channel.readyState === "open") {
            await new Promise((resolve) => window.setTimeout(resolve, 25));
          }
          if (channel.readyState !== "open") throw new Error("La conexión se interrumpió.");
          const chunk = await file.slice(offset, offset + chunkSize).arrayBuffer();
          channel.send(chunk);
          sentBytes += chunk.byteLength;
          setTransferProgress(totalBytes ? Math.round((sentBytes / totalBytes) * 100) : 100);
        }
        channel.send(JSON.stringify({ type: "file-end" }));
      }

      channel.send(JSON.stringify({ type: "transfer-end", transferId: transfer.id }));
      setTransferProgress(100);
      setTransferStatus("Enviado; esperando confirmación del usuario destino...");
      if (relayFallbackTimerRef.current) window.clearTimeout(relayFallbackTimerRef.current);
      relayFallbackTimerRef.current = window.setTimeout(() => {
        if (pendingTransferRef.current?.id === transfer.id) {
          void relayFallbackHandlerRef.current(transfer.to);
        }
      }, 6000);
    } finally {
      setIsTransferActive(false);
    }
  }, [deviceAlias]);

  useEffect(() => {
    transferHandlerRef.current = sendTransfer;
  }, [sendTransfer]);

  const buildOfflinePackage = useCallback(async (transfer: OutgoingTransfer): Promise<OfflinePackage> => {
    const files: OfflineFile[] = [];
    for (const file of transfer.files) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let offset = 0; offset < bytes.length; offset += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
      }
      files.push({ name: file.name, mimeType: file.type, size: file.size, base64: btoa(binary) });
    }
    return { transferId: transfer.id, from: deviceAlias, title: transfer.title, text: transfer.text, files };
  }, [deviceAlias]);

  const sendOfflinePackage = useCallback(async (targetId: string) => {
    const transfer = pendingTransferRef.current;
    const socket = websocketRef.current;
    if (!transfer || !socket || socket.readyState !== WebSocket.OPEN) return;
    const totalBytes = transfer.files.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > 20 * 1024 * 1024) {
      setError("El buzón offline admite archivos de hasta 20 MB.");
      return;
    }
    const packageData = await buildOfflinePackage(transfer);
    if (pendingTransferRef.current?.id !== transfer.id) return;
    socket.send(JSON.stringify({ type: "offline-enqueue", targetId, package: packageData }));
    relayFallbackUsedRef.current = true;
    if (relayFallbackTimerRef.current) {
      window.clearTimeout(relayFallbackTimerRef.current);
      relayFallbackTimerRef.current = null;
    }
  }, [buildOfflinePackage]);

  const sendRelayPackage = useCallback(async (targetId: string) => {
    if (relayFallbackUsedRef.current) return;
    const transfer = pendingTransferRef.current;
    const socket = websocketRef.current;
    if (!transfer || !socket || socket.readyState !== WebSocket.OPEN) return;
    const totalBytes = transfer.files.reduce((sum, file) => sum + file.size, 0);
    if (totalBytes > 20 * 1024 * 1024) {
      setError("El relay admite archivos de hasta 20 MB.");
      return;
    }
    relayFallbackUsedRef.current = true;
    const packageData = await buildOfflinePackage(transfer);
    if (pendingTransferRef.current?.id !== transfer.id) return;
    socket.send(JSON.stringify({ type: "relay-payload", targetId, payload: { package: packageData } }));
    if (relayFallbackTimerRef.current) window.clearTimeout(relayFallbackTimerRef.current);
    relayFallbackTimerRef.current = window.setTimeout(() => {
      const current = pendingTransferRef.current;
      if (current?.id === transfer.id) {
        relayFallbackUsedRef.current = false;
        void sendOfflinePackage(targetId).catch(() => setError("No se pudo guardar el envío offline."));
      }
    }, 6000);
  }, [buildOfflinePackage]);

  useEffect(() => {
    relayFallbackHandlerRef.current = sendRelayPackage;
  }, [sendRelayPackage]);

  const applyOfflinePackage = useCallback((packageData: OfflinePackage) => {
    if (packageData.transferId && receivedTransferIdsRef.current.has(packageData.transferId)) return;
    if (packageData.transferId) receivedTransferIdsRef.current.add(packageData.transferId);
    setReceivedFrom(packageData.from || "Usuario desconocido");
    setReceivedTitle(packageData.title || "Envío");
    setReceivedText((current) => current && packageData.text
      ? `${current}\n\n${packageData.text}`
      : packageData.text || current);
    const restoredFiles = (packageData.files || []).map((file) => {
      const binary = atob(file.base64);
      const bytes = new Uint8Array(binary.length);
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
      const blob = new Blob([bytes], { type: file.mimeType || "application/octet-stream" });
      return { name: file.name, size: file.size, url: URL.createObjectURL(blob) };
    });
    setReceivedFiles((current) => [...current, ...restoredFiles]);
    recordReceivedHistory({
      id: packageData.transferId || crypto.randomUUID(),
      from: packageData.from || "Usuario desconocido",
      title: packageData.title || "Envío",
      text: packageData.text || "",
      fileNames: (packageData.files || []).map((file) => file.name),
      receivedAt: Date.now(),
    });
    setTransferProgress(100);
    setTransferStatus("Paquete recibido desde el buzón offline.");
  }, [recordReceivedHistory]);

  const handleSignal = useCallback((message: SignalMessage) => {
    if (message.type === "offline-deliver") {
      for (const item of message.packages || []) {
        applyOfflinePackage(item.package);
        const socket = websocketRef.current;
        if (socket?.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: "offline-ack", packageId: item.id }));
        }
      }
      return;
    }

    if (message.type === "relay-payload") {
      const packageData = message.payload?.package;
      if (packageData) {
        applyOfflinePackage(packageData);
        const socket = websocketRef.current;
        if (socket?.readyState === WebSocket.OPEN && message.from) {
          socket.send(JSON.stringify({ type: "relay-ack", to: message.from, transferId: packageData.transferId }));
        }
        setTransferStatus("Paquete recibido por relay WebSocket.");
      }
      return;
    }

    if (message.type === "relay-ack" && message.transferId) {
      confirmOutgoingTransfer(message.transferId, true);
      return;
    }

    if (message.type === "delivery") {
      if (message.confirmation) {
        const pending = pendingTransferRef.current;
        pendingTransferRef.current = null;
        setIsTransferActive(false);
        setIsLargeTransfer(false);
        setTransferProgress(100);
        setTransferStatus(message.confirmation);
        if (relayFallbackTimerRef.current) {
          window.clearTimeout(relayFallbackTimerRef.current);
          relayFallbackTimerRef.current = null;
        }
        if (pending) relayFallbackUsedRef.current = true;
        return;
      }
      if (message.status === "notified") {
        setTransferStatus("Envío guardado en buzón offline y aviso push enviado.");
      } else if (message.status === "offline") {
        setTransferStatus("Dispositivo desconectado. Guardando en buzón offline...");
        if (message.to) void sendOfflinePackage(message.to).catch(() => setError("No se pudo guardar el envío offline."));
      } else if (message.status === "delivered") {
        setTransferStatus("Relay enviado. Esperando confirmación del usuario destino...");

      } else if (message.status === "too-large") {
        setError("El paquete supera el límite de 20 MB para el buzón offline.");
      } else if (message.status === "online") {
        setTransferStatus("Dispositivo conectado. Preparando transferencia directa...");
      }
      return;
    }

    if (message.type === "relay-delivery") {
      if (message.status === "queued") {
        pendingTransferRef.current = null;
        if (relayFallbackTimerRef.current) {
          window.clearTimeout(relayFallbackTimerRef.current);
          relayFallbackTimerRef.current = null;
        }
        setIsTransferActive(false);
        setIsLargeTransfer(false);
        setTransferProgress(100);
        setTransferStatus("Guardado en buzón offline; se entregará al conectar el usuario.");
      }
      if (message.status === "delivered") setTransferStatus("Relay enviado. Esperando confirmación del usuario destino...");
      if (message.status === "offline" && message.targetId) void sendOfflinePackage(message.targetId);
      if (message.status === "too-large") setError("El relay admite archivos de hasta 20 MB.");
      return;
    }

    if (message.type !== "signal" || !message.from || !message.payload) return;
    const { from, payload } = message;

    void (async () => {
      try {
        await ensureIceServers();
        const peer = createPeer(from);
        if (payload.kind === "offer" && payload.description) {
          await peer.setRemoteDescription(payload.description);
          for (const candidate of pendingCandidatesRef.current.splice(0)) {
            await peer.addIceCandidate(candidate);
          }
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          sendSignal(from, { kind: "answer", description: peer.localDescription?.toJSON() });
        } else if (payload.kind === "answer" && payload.description) {
          await peer.setRemoteDescription(payload.description);
          for (const candidate of pendingCandidatesRef.current.splice(0)) {
            await peer.addIceCandidate(candidate);
          }
        } else if (payload.kind === "candidate" && payload.candidate) {
          if (peer.remoteDescription) {
            await peer.addIceCandidate(payload.candidate);
          } else {
            pendingCandidatesRef.current.push(payload.candidate);
          }
        }
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "No se pudo negociar la conexión P2P.");
      }
    })();
  }, [applyOfflinePackage, confirmOutgoingTransfer, createPeer, ensureIceServers, sendOfflinePackage, sendSignal]);

  useEffect(() => {
    signalHandlerRef.current = handleSignal;
  }, [handleSignal]);

  useEffect(() => {
    const storedAlias = localStorage.getItem("sendit-device-alias") || "";
    const storedPin = localStorage.getItem("sendit-device-pin") || "";
    if (storedAlias && storedPin) {
      const username = storedAlias.trim().toLowerCase();
      startTransition(() => {
        setDeviceAlias(username);
        setDevicePin(storedPin);
        setDeviceId(username);
      });
      localStorage.setItem("sendit-device-id", username);
    } else {
      localStorage.removeItem("sendit-device-id");
    }
    localStorage.removeItem("sendit-device-secret");

    try {
      const history = JSON.parse(localStorage.getItem("sendit-received-history") || "[]");
      if (Array.isArray(history)) {
        const recentHistory = history.slice(0, 4) as ReceivedHistoryEntry[];
        receivedTransferIdsRef.current = new Set(recentHistory.map((entry) => entry.id));
        startTransition(() => setReceivedHistory(recentHistory));
      }
    } catch {
      localStorage.removeItem("sendit-received-history");
    }

    try {
      const storedDevices = JSON.parse(localStorage.getItem("sendit-known-devices") || "[]");
      if (Array.isArray(storedDevices)) {
        startTransition(() => setKnownDevices(storedDevices));
      }
    } catch {
      localStorage.removeItem("sendit-known-devices");
    }

  }, []);

  useEffect(() => {
    if (!deviceId) return;
    let disposed = false;
    let registrationRejected = false;
    let reconnectTimer: number | undefined;
    let socket: WebSocket;

    const connect = () => {
      if (disposed) return;
      socket = new WebSocket(getSignalWebSocketUrl());
      websocketRef.current = socket;
      socket.onopen = () => {
        socket.send(JSON.stringify({
          type: "register",
          deviceId,
          alias: deviceAlias.trim().toLowerCase(),
          pin: devicePin,
        }));
        const pending = pendingTransferRef.current;
        if (pending && channelRef.current?.readyState !== "open") {
          relayFallbackUsedRef.current = false;
          void relayFallbackHandlerRef.current(pending.to);
        }
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as SignalMessage;
          if (message.type === "registered") {
            setSignalStatus("Usuario en línea");
            setIdentityFeedback(`@${deviceAlias} está conectado y listo para recibir.`);
          }
          if (message.type === "error") {
            registrationRejected = true;
            const messageText = message.message || message.payload?.message || "No se pudo registrar el usuario.";
            setError(messageText);
            setIdentityFeedback(messageText);
            socket.close();
            return;
          }
          signalHandlerRef.current(message);
        } catch {
          setError("El servidor de señalización envió una respuesta inválida.");
        }
      };
      socket.onerror = () => setSignalStatus("Sin conexión de señalización");
      socket.onclose = () => {
        if (disposed || registrationRejected) return;
        setSignalStatus("Reconectando señalización...");
        reconnectTimer = window.setTimeout(connect, 2500);
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      socket?.close();
      websocketRef.current = null;
    };
  }, [deviceId, identityRevision]);

  useEffect(() => {
    if (!deviceId || !("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window) || Notification.permission !== "granted") return;
    let disposed = false;
    void (async () => {
      try {
        const registration = await navigator.serviceWorker.getRegistration("/sw.js");
        const subscription = await registration?.pushManager.getSubscription();
        if (!subscription || disposed) return;
        const response = await fetch(`${getSignalHttpUrl()}/push/subscribe`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ deviceId, subscription: subscription.toJSON() }),
        });
        if (response.ok && !disposed) setNotificationStatus("Avisos activos en este usuario");
      } catch {
        if (!disposed) setNotificationStatus("Avisos pendientes de reconexión");
      }
    })();
    return () => { disposed = true; };
  }, [deviceId]);

  const addDevice = () => {
    const id = targetId.trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,32}$/.test(id) || id === deviceId) {
      setError("Introduce el nombre de usuario de otra persona.");
      return;
    }
    const next = [
      { id, name: deviceName.trim() || id },
      ...knownDevices.filter((device) => device.id !== id),
    ];
    setKnownDevices(next);
    localStorage.setItem("sendit-known-devices", JSON.stringify(next));
    setTargetId(id);
    setDeviceName("");
    setError("");
  };

  const saveDeviceAlias = () => {
    const alias = deviceAlias.trim().toLowerCase();
    if (!/^[a-z0-9_-]{2,32}$/.test(alias)) {
      const feedback = "Usa 2-32 caracteres: letras, números, guion o guion bajo.";
      setError(feedback);
      setIdentityFeedback(feedback);
      return;
    }
    if (!/^\d{4}$/.test(devicePin)) {
      const feedback = "El PIN debe tener exactamente 4 dígitos.";
      setError(feedback);
      setIdentityFeedback(feedback);
      return;
    }
    localStorage.setItem("sendit-device-alias", alias);
    localStorage.setItem("sendit-device-pin", devicePin);
    localStorage.setItem("sendit-device-id", alias);
    setDeviceAlias(alias);
    setDeviceId(alias);
    setIdentityRevision((current) => current + 1);
    setIsChangingUsername(false);
    setError("");
    setIdentityFeedback(`Usuario @${alias} guardado. Conectando...`);
  };

  const cancelUsernameChange = () => {
    setDeviceAlias(localStorage.getItem("sendit-device-alias") || "");
    setDevicePin(localStorage.getItem("sendit-device-pin") || "");
    setIsChangingUsername(false);
    setIdentityFeedback("");
    setError("");
  };

  const launchPaperPlanes = useCallback((recipientId: string, burst = false) => {
    const source = sendButtonRef.current;
    const destination = deviceCardRefs.current[recipientId];
    if (!source || !destination) return;

    const sourceRect = source.getBoundingClientRect();
    const destinationRect = destination.getBoundingClientRect();
    const startX = sourceRect.left + sourceRect.width / 2;
    const startY = sourceRect.top + sourceRect.height / 2;
    const targetX = destinationRect.left + destinationRect.width / 2;
    const targetY = destinationRect.top + destinationRect.height / 2;
    const dx = targetX - startX;
    const dy = targetY - startY;
    const angle = Math.atan2(dy, dx) * (180 / Math.PI) + 45;
    const midX = (startX + targetX) / 2;
    const midY = (startY + targetY) / 2;
    const planeCount = burst ? 5 : 1;

    for (let index = 0; index < planeCount; index += 1) {
      const delay = burst ? index * 140 : 0;
      const duration = 920 + index * 70;
      const plane: FlightPlane = {
        id: flightIdRef.current++,
        startX,
        startY,
        midX,
        midY,
        targetX,
        targetY,
        angle,
        duration,
      };

      const timer = window.setTimeout(() => {
        setFlightPlanes((current) => [...current, plane]);
        const impactTimer = window.setTimeout(() => {
          setFlightPlanes((current) => current.filter((item) => item.id !== plane.id));
          completionNonceRef.current += 1;
          const completionNonce = completionNonceRef.current;
          setCompletionImpact({ deviceId: recipientId, nonce: completionNonce });
          const completionTimer = window.setTimeout(() => {
            setCompletionImpact((current) => current?.nonce === completionNonce ? null : current);
          }, 550);
          flightTimersRef.current.push(completionTimer);
        }, duration);
        flightTimersRef.current.push(impactTimer);
      }, delay);
      flightTimersRef.current.push(timer);
    }
  }, []);

  useEffect(() => {
    if (!isTransferActive || !isLargeTransfer) return;
    const burstTimer = window.setInterval(() => {
      launchPaperPlanes(targetId, true);
    }, 1600);
    return () => window.clearInterval(burstTimer);
  }, [isLargeTransfer, isTransferActive, launchPaperPlanes, targetId]);

  useEffect(() => {
    return () => {
      flightTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      flightTimersRef.current = [];
      if (relayFallbackTimerRef.current) window.clearTimeout(relayFallbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
        event.preventDefault();
        formRef.current?.requestSubmit();
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        setText("");
      }
    };

    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const startTransfer = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    const recipientId = targetId.trim();
    if (!deviceId) {
      setError("Fija primero tu nombre de usuario en Destino.");
      return;
    }
    if (!recipientId || (!text.trim() && files.length === 0)) {
      setError("Añade un dispositivo y contenido para enviar.");
      return;
    }
    if (websocketRef.current?.readyState !== WebSocket.OPEN) {
      setError("El servidor de señalización no está disponible.");
      return;
    }

    pendingTransferRef.current = {
      id: crypto.randomUUID(),
      to: recipientId,
      title: title.trim() || "Envío",
      text,
      files,
    };
    relayFallbackUsedRef.current = false;
    if (relayFallbackTimerRef.current) {
      window.clearTimeout(relayFallbackTimerRef.current);
      relayFallbackTimerRef.current = null;
    }
    setTransferProgress(0);
    setTransferStatus("Buscando al dispositivo...");

    const largeTransfer = files.some((file) => file.size >= largeTransferBytes);
    setIsLargeTransfer(largeTransfer);
    launchPaperPlanes(recipientId, largeTransfer);

    try {
      if (peerRef.current?.connectionState === "connected" && activePeerIdRef.current === recipientId && channelRef.current?.readyState === "open") {
        await sendTransfer(channelRef.current);
        return;
      }

      await ensureIceServers();
      const peer = createPeer(recipientId);
      const channel = peer.createDataChannel("sendit-transfer");
      channelRef.current = channel;
      wireChannel(channel);
      const offer = await peer.createOffer();
      await peer.setLocalDescription(offer);
      sendSignal(recipientId, { kind: "offer", description: peer.localDescription?.toJSON() });
      relayFallbackUsedRef.current = false;
      if (relayFallbackTimerRef.current) window.clearTimeout(relayFallbackTimerRef.current);
      relayFallbackTimerRef.current = window.setTimeout(() => {
        void sendRelayPackage(recipientId);
      }, 4000);
      setTransferStatus("Esperando conexión directa. Se activará el relay automáticamente si falla.");
    } catch (caught) {
      setIsTransferActive(false);
      setIsLargeTransfer(false);
      await sendRelayPackage(recipientId);
      setError(caught instanceof Error ? caught.message : "No se pudo iniciar el WebRTC; se intentó el relay.");
    }
  };

  const enableNotifications = async () => {
    try {
      if (!deviceId) {
        throw new Error("Fija primero tu nombre de usuario en Destino.");
      }
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
        throw new Error("Este navegador no admite notificaciones push.");
      }
      if (!window.isSecureContext && location.hostname !== "localhost") {
        throw new Error("Las notificaciones requieren HTTPS.");
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("No se concedió permiso de notificaciones.");

      const registration = await navigator.serviceWorker.register("/sw.js");
      const signalHttpUrl = getSignalHttpUrl();
      const keyResponse = await fetch(`${signalHttpUrl}/push/public-key`);
      const { publicKey } = await keyResponse.json();
      if (!keyResponse.ok || !publicKey) throw new Error("El servidor no tiene push configurado.");

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: fromBase64Url(publicKey),
      });
      const response = await fetch(`${signalHttpUrl}/push/subscribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deviceId, subscription: subscription.toJSON() }),
      });
      if (!response.ok) {
        const result = await response.json();
        throw new Error(result.error || "No se pudo registrar la suscripción push.");
      }
      setNotificationStatus("Notificaciones activas en este navegador");
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudieron activar las notificaciones.");
    }
  };

  const selectMobileTab = (tab: "send" | "devices" | "received") => {
    setMobileTab(tab);
    if (appContentRef.current) {
      appContentRef.current.scrollTop = 0;
    }
  };

  const hasReceived = Boolean(receivedText || receivedFiles.length > 0);
  const progressStyle = { "--progress": transferProgress / 100 } as CSSProperties;

  return (
    <main className="app-shell">
      <AsciiBackground />
      <header className="app-header reveal reveal--1">
        <span className="wordmark">
          <Image className="wordmark__mark" src="/icon.svg" width={22} height={22} alt="" aria-hidden="true" priority unoptimized />
          <span className="wordmark__text">SendIt!</span>
        </span>
        <span className="status" data-live={deviceId ? signalStatus.includes("en línea") : false}>
          <span className="status__dot" />
          {deviceId ? signalStatus : "Sin usuario configurado"}
        </span>
      </header>

      <div className="app-frame" ref={appContentRef}>
        <div className="ambient-glow" aria-hidden="true" />

        <section className="workspace" data-mobile-tab={mobileTab}>
          <form ref={formRef} onSubmit={startTransfer} className="surface compose reveal reveal--3" data-view="send">
            {knownDevices.length > 0 ? (
              <div className="device-picker" aria-label="Seleccionar dispositivo de destino">
                <span className="field__label">Usuarios</span>
                <div className="device-picker__track">
                  {knownDevices.map((device) => {
                    const kind = deviceKindOverrides[device.id] ?? detectDeviceKind(device.name);
                    const completionImpacted = completionImpact?.deviceId === device.id;
                    return (
                      <DeviceCard
                        key={device.id}
                        device={device}
                        kind={kind}
                        active={targetId === device.id}
                        completionImpacted={completionImpacted}
                        completionNonce={completionImpacted ? completionImpact?.nonce ?? 0 : 0}
                        onSelect={setTargetId}
                        onToggleKind={toggleDeviceKind}
                        onRemove={removeDevice}
                        onRegister={registerDeviceCard}
                      />
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="compose__head">
              <h2 className="section-title">Enviar</h2>
              <span className="meta">{connectionStatus}</span>
            </div>

            <div className="field">
              <label className="field__label" htmlFor="title">Título (opcional)</label>
              <input id="title" className="field__control" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Asunto o título opcional" />
            </div>

            <div className="field">
              <label className="field__label" htmlFor="message">Texto</label>
              <textarea id="message" className="field__control" value={text} onChange={(event) => setText(event.target.value)} rows={5} placeholder="Mensaje" />
            </div>

            <div className="field">
              <span className="field__label">Archivos adjuntos</span>
              <label className="filepick" htmlFor="files">Seleccionar archivos</label>
              <input id="files" type="file" multiple className="sr-only" onChange={(event) => setFiles(Array.from(event.target.files || []))} />
              <span className="meta" style={{ display: "block", marginTop: "4px" }}>Límite recomendado: 30 MB por envío. Ambos dispositivos deben estar abiertos.</span>
              {files.length > 0 ? (
                <ul className="filelist">
                  {files.map((file, index) => (
                    <li key={`${file.name}-${index}`}>
                      <span>{file.name}</span>
                      <span>{(file.size / 1024 / 1024).toFixed(1)} MB</span>
                      <button
                        type="button"
                        className="filelist__remove"
                        aria-label={`Eliminar archivo ${file.name}`}
                        title={`Eliminar ${file.name}`}
                        onClick={() => setFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))}
                      >
                        <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
                          <path d="M5 5l14 14M19 5 5 19" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                        </svg>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            <button ref={sendButtonRef} type="submit" className="btn btn--primary btn--block" data-sending={isTransferActive} disabled={!deviceId || !targetId.trim() || (!text.trim() && files.length === 0)}>
              Enviar
            </button>

            {transferStatus ? <p className="status-line reveal reveal--5">{transferStatus}</p> : null}
            {transferProgress > 0 ? (
              <div className="progress reveal reveal--6" data-active={isTransferActive || transferProgress < 100} role="progressbar" aria-label="Progreso de transferencia" aria-valuenow={transferProgress} aria-valuemin={0} aria-valuemax={100}>
                <div className="progress__bar" style={progressStyle} />
              </div>
            ) : null}
          </form>

          <aside className="rail" data-view="devices">
            <div className="surface rail__block reveal reveal--4">
              <h2 className="section-title">Usuario</h2>
              <span className="device-identity-id" data-empty={!deviceAlias} aria-label="Nombre de usuario">
                {deviceAlias ? `@${deviceAlias}` : "Sin usuario fijado"}
              </span>
              {deviceAlias && !isChangingUsername ? (
                <button type="button" className="btn btn--quiet btn--block" onClick={() => setIsChangingUsername(true)}>Cambiar nombre</button>
              ) : null}
              {(!deviceAlias || isChangingUsername) ? (
                <>
                  <div className="field">
                    <label className="field__label" htmlFor="device-alias">Nombre de usuario</label>
                    <input id="device-alias" className="field__control field__control--mono" autoComplete="username" value={deviceAlias} onChange={(event) => { setDeviceAlias(event.target.value); setIdentityFeedback(""); }} placeholder="tu-usuario" />
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor="device-pin">PIN de 4 dígitos</label>
                    <input id="device-pin" className="field__control field__control--mono" type="password" inputMode="numeric" autoComplete="current-password" maxLength={4} value={devicePin} onChange={(event) => { setDevicePin(event.target.value.replace(/[^0-9]/g, "")); setIdentityFeedback(""); }} placeholder="PIN de 4 dígitos" />
                    <span className="meta" style={{ display: "block", marginTop: "4px" }}>Protege tu nombre de usuario para que nadie más lo registre.</span>
                  </div>
                  <button type="button" className="btn btn--quiet btn--block" onClick={saveDeviceAlias}>{deviceId ? "Guardar usuario" : "Fijar usuario"}</button>
                  {deviceId ? <button type="button" className="btn btn--text btn--block" onClick={cancelUsernameChange}>Cancelar</button> : null}
                </>
              ) : null}
              <p className="identity-feedback" role="status" aria-live="polite" data-visible={Boolean(identityFeedback)}>
                {identityFeedback}
              </p>
              <div className="field-row">
                <button type="button" className="btn btn--quiet" aria-label="Copiar nombre de usuario" disabled={!deviceAlias} onClick={() => void navigator.clipboard.writeText(deviceAlias)}>
                  Copiar usuario
                </button>
              </div>
            </div>

            <div className="surface rail__block reveal reveal--5">
              <h2 className="section-title">Destino</h2>
              <div className="field">
                <label className="field__label" htmlFor="device-id">Usuario destinatario</label>
                <input id="device-id" className="field__control field__control--mono" autoComplete="off" value={targetId} onChange={(event) => setTargetId(event.target.value.toLowerCase())} placeholder="usuario-destino" />
              </div>
              <div className="field">
                <label className="field__label" htmlFor="device-name">Nombre del dispositivo</label>
                <input id="device-name" className="field__control" value={deviceName} onChange={(event) => setDeviceName(event.target.value)} placeholder="Ej. Portátil o Móvil" />
              </div>
              <button type="button" className="btn btn--quiet btn--block" onClick={addDevice}>Guardar</button>
            </div>

            <div className="surface rail__block reveal reveal--6">
              <h2 className="section-title">Notificaciones</h2>
              <span className="meta">{notificationStatus}</span>
              <button type="button" className="btn btn--quiet btn--block" onClick={() => void enableNotifications()}>Activar</button>
            </div>
          </aside>
        </section>

        <div className="terminal-shortcuts" aria-label="Atajos de teclado">
          <span><kbd>Ctrl+Enter</kbd> / <kbd>Cmd+Enter</kbd> = Enviar</span>
          <span className="terminal-shortcuts__separator" aria-hidden="true">·</span>
          <span><kbd>Esc</kbd> = Limpiar</span>
        </div>
        <p className="meta" style={{ textAlign: "center", marginTop: "8px", fontSize: "0.8rem", opacity: 0.8 }}>
          Privacidad: Conexión directa P2P mediante WebRTC (los archivos no se almacenan en servidores).
        </p>

        <section
          className={`surface received reveal reveal--7 ${mobileTab === "received" ? "is-mobile-active" : ""}`}
          data-has-content={hasReceived || Boolean(receivedTitle)}
        >
          <div className="compose__head received__head">
            <div>
              <h2 className="section-title">Recibido</h2>
              {receivedFrom ? <span className="meta">De @{receivedFrom}</span> : null}
            </div>
            {receivedTitle ? <span className="meta">{receivedTitle}</span> : null}
          </div>
          {receivedText ? (
            <button
              type="button"
              className="btn btn--quiet received__copy"
              onClick={() => void navigator.clipboard.writeText(receivedText).then(() => setTransferStatus("Texto copiado."), () => setError("No se pudo copiar el texto."))}
            >
              Copiar texto
            </button>
          ) : null}
          {receivedText ? <pre className="received__body">{receivedText}</pre> : null}
          {receivedFiles.length > 0 ? (
            <ul className="received__files">
              {receivedFiles.map((file) => (
                <li key={`${file.name}-${file.url}`}>
                  <span>{file.name} · {(file.size / 1024 / 1024).toFixed(1)} MB</span>
                  <a href={file.url} download={file.name}>Descargar</a>
                </li>
              ))}
            </ul>
          ) : null}
          {!hasReceived ? <p className="meta">Aquí aparecerán los archivos y mensajes que recibas de otros dispositivos.</p> : null}
          {receivedHistory.length > 0 ? (
            <div className="received-history">
              <h3 className="field__label">Últimos envíos</h3>
              <ul>
                {receivedHistory.map((entry) => (
                  <li key={entry.id}>
                    <button
                      type="button"
                      className="received-history__entry"
                      onClick={() => {
                        setReceivedFrom(entry.from);
                        setReceivedTitle(entry.title);
                        setReceivedText(entry.text);
                        setReceivedFiles([]);
                      }}
                    >
                      <span className="received-history__title">@{entry.from} · {entry.title}</span>
                      <span className="received-history__summary">{entry.text || entry.fileNames.join(", ") || "Sin texto"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {error ? <p role="alert" className="alert reveal reveal--9">{error}</p> : null}
      </div>

      <nav className="tabbar reveal reveal--10" aria-label="Navegación principal">
        <button
          type="button"
          className={`tab ${mobileTab === "send" ? "active" : ""}`}
          onClick={() => selectMobileTab("send")}
          aria-current={mobileTab === "send" ? "page" : undefined}
        >
          <svg className="tab__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span>Enviar</span>
        </button>
        <button
          type="button"
          className={`tab ${mobileTab === "devices" ? "active" : ""}`}
          onClick={() => selectMobileTab("devices")}
          aria-current={mobileTab === "devices" ? "page" : undefined}
        >
          <svg className="tab__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <rect x="3" y="4" width="12" height="16" rx="2" stroke="currentColor" strokeWidth="1.6" />
            <path d="M19 8v8M21 10v4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
          <span>Destino</span>
        </button>
        <button
          type="button"
          className={`tab ${mobileTab === "received" ? "active" : ""}`}
          onClick={() => selectMobileTab("received")}
          aria-current={mobileTab === "received" ? "page" : undefined}
        >
          <span className="tab__icon-wrap">
            <svg className="tab__icon" viewBox="0 0 24 24" fill="none" aria-hidden="true">
              <path d="M12 3v12m0 0l-4-4m4 4l4-4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            {hasReceived ? <span className="tab__badge" aria-hidden="true" /> : null}
          </span>
          <span>Recibido</span>
        </button>
      </nav>

      <div className="flight-layer" aria-hidden="true">
        {flightPlanes.map((plane) => (
          <span
            key={plane.id}
            className="flight-plane"
            style={{
              "--start-x": `${plane.startX}px`,
              "--start-y": `${plane.startY}px`,
              "--mid-x": `${plane.midX}px`,
              "--mid-y": `${plane.midY}px`,
              "--target-x": `${plane.targetX}px`,
              "--target-y": `${plane.targetY}px`,
              "--angle": `${plane.angle}deg`,
              "--flight-path": `path("M ${plane.startX} ${plane.startY} Q ${plane.midX} ${plane.midY - 35} ${plane.targetX} ${plane.targetY}")`,
              "--flight-duration": `${plane.duration}ms`,
            } as CSSProperties}
          >
            <PaperPlane />
          </span>
        ))}
      </div>
    </main>
  );
}
