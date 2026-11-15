"use client";

import { startTransition, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";

type KnownDevice = { id: string; name: string };
type ReceivedFile = { name: string; size: number; url: string };
type IncomingFile = { name: string; mimeType: string; size: number; chunks: BlobPart[] };
type SignalMessage = {
  type: string;
  from?: string;
  to?: string;
  status?: string;
  payload?: {
    kind: "offer" | "answer" | "candidate";
    description?: RTCSessionDescriptionInit;
    candidate?: RTCIceCandidateInit;
  };
};
type OutgoingTransfer = { to: string; title: string; text: string; files: File[] };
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
const initialIceServers: RTCIceServer[] = process.env.NEXT_PUBLIC_STUN_URL
  ? [{ urls: process.env.NEXT_PUBLIC_STUN_URL }]
  : [];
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
    const cursorRadius = 120;
    const watermark = "SENDIT // P2P // DIRECT // ";
    const structuralGlyphs = "+:./*#%=";
    const scrambleGlyphs = "@#%&*+=/<>~^?";
    const motionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
    let width = 0;
    let height = 0;
    let columns = 0;
    let rows = 0;
    let mouseX = -1000;
    let mouseY = -1000;
    let frame = 0;
    let animationFrame = 0;
    let running = false;

    const baseCharacter = (column: number, row: number) => {
      const index = row * columns + column;
      const watermarkCharacter = watermark[index % watermark.length];
      return watermarkCharacter === " "
        ? structuralGlyphs[(index * 7 + row * 3 + column) % structuralGlyphs.length]
        : watermarkCharacter;
    };

    const draw = (animated: boolean) => {
      context.clearRect(0, 0, width, height);
      context.font = "12px monospace";
      context.textBaseline = "middle";

      for (let row = 0; row < rows; row += 1) {
        for (let column = 0; column < columns; column += 1) {
          const x = column * cellWidth;
          const y = row * cellHeight + cellHeight / 2;
          const distance = Math.hypot(x + cellWidth / 2 - mouseX, y - mouseY);
          const influence = Math.max(0, 1 - distance / cursorRadius);
          let character = baseCharacter(column, row);
          let color = "rgba(255, 255, 255, 0.065)";

          if (influence > 0) {
            if (animated && frame % 3 === 0) {
              character = scrambleGlyphs[Math.floor(Math.random() * scrambleGlyphs.length)];
            }
            const alpha = 0.065 + influence * (0.55 - 0.065);
            color = `rgba(217, 138, 84, ${alpha})`;
          }

          context.fillStyle = color;
          context.fillText(character, x, y);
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
      if (motionQuery.matches) draw(false);
    };

    const animate = () => {
      if (!running) return;
      frame += 1;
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
      mouseX = event.clientX;
      mouseY = event.clientY;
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
    motionQuery.addEventListener("change", handleMotionChange);
    if (motionQuery.matches) draw(false);
    else start();

    return () => {
      stop();
      window.removeEventListener("resize", resize);
      window.removeEventListener("pointermove", handlePointerMove);
      motionQuery.removeEventListener("change", handleMotionChange);
    };
  }, []);

  return <canvas ref={canvasRef} className="ascii-background" aria-hidden="true" />;
}

type DeviceCardProps = {
  device: KnownDevice;
  kind: DeviceKind;
  active: boolean;
  impacted: boolean;
  impactNonce: number;
  completionImpacted: boolean;
  completionNonce: number;
  onSelect: (id: string) => void;
  onToggleKind: (id: string, currentKind: DeviceKind) => void;
  onRegister: (id: string, element: HTMLElement | null) => void;
};

function DeviceCard({ device, kind, active, impacted, impactNonce, completionImpacted, completionNonce, onSelect, onToggleKind, onRegister }: DeviceCardProps) {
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
      data-impact={impacted}
    >
      <div className="device-card__surface">
        <button
          type="button"
          className="device-card__select"
          aria-pressed={active}
          onClick={() => onSelect(device.id)}
        >
          <span className="device-card__name">{device.name}</span>
          <span className="device-card__id">{device.id}</span>
        </button>
        <button
          type="button"
          className="device-card__icon"
          aria-label={`Cambiar icono de ${device.name}`}
          title="Cambiar tipo"
          onClick={() => onToggleKind(device.id, kind)}
        >
          <DeviceKindIcon kind={kind} />
        </button>
        <span className="device-card__indicator" aria-hidden="true" />
        <span className="device-card__selected-ring" aria-hidden="true" />
        <span key={impactNonce} className="device-card__flash" aria-hidden="true" />
        <span key={completionNonce} className="device-card__completion-flash" aria-hidden="true" />
      </div>
    </article>
  );
}

const idAdjectives = [
  "brave", "bright", "calm", "clever", "cosmic", "crimson", "curious", "daring",
  "electric", "gentle", "golden", "happy", "hidden", "lucky", "misty", "noble",
  "quiet", "rapid", "silver", "solar", "swift", "tidy", "velvet", "wild",
] as const;

const idNames = [
  "anchor", "badger", "beacon", "cactus", "comet", "coral", "dolphin", "eagle",
  "falcon", "ferret", "fox", "hazel", "heron", "koala", "lantern", "lynx",
  "maple", "moose", "otter", "panda", "penguin", "raven", "salmon", "walrus",
] as const;

function generateReadableId() {
  const adjective = idAdjectives[Math.floor(Math.random() * idAdjectives.length)];
  const name = idNames[Math.floor(Math.random() * idNames.length)];
  return `${adjective}-${name}`;
}

function fromBase64Url(value: string) {
  const padding = "=".repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(base64), (character) => character.charCodeAt(0));
}

export default function Home() {
  const [deviceId, setDeviceId] = useState("");
  const [savedId, setSavedId] = useState("");
  const [knownDevices, setKnownDevices] = useState<KnownDevice[]>([]);
  const [targetId, setTargetId] = useState("");
  const [deviceName, setDeviceName] = useState("");
  const [deviceKindOverrides, setDeviceKindOverrides] = useState<Record<string, DeviceKind>>({});
  const [title, setTitle] = useState("Envío");
  const [text, setText] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [signalStatus, setSignalStatus] = useState("Conectando...");
  const [connectionStatus, setConnectionStatus] = useState("Sin conexión P2P");
  const [mobileTab, setMobileTab] = useState<"send" | "devices" | "received">("send");
  const appContentRef = useRef<HTMLDivElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const [transferStatus, setTransferStatus] = useState("");
  const [transferProgress, setTransferProgress] = useState(0);
  const [receivedText, setReceivedText] = useState("");
  const [receivedTitle, setReceivedTitle] = useState("");
  const [receivedFiles, setReceivedFiles] = useState<ReceivedFile[]>([]);
  const [notificationStatus, setNotificationStatus] = useState("Avisos desactivados");
  const [error, setError] = useState("");
  const [isTransferActive, setIsTransferActive] = useState(false);
  const [isLargeTransfer, setIsLargeTransfer] = useState(false);
  const [flightPlanes, setFlightPlanes] = useState<FlightPlane[]>([]);
  const [deviceImpact, setDeviceImpact] = useState<{ deviceId: string; nonce: number } | null>(null);
  const [completionImpact, setCompletionImpact] = useState<{ deviceId: string; nonce: number } | null>(null);

  const sendButtonRef = useRef<HTMLButtonElement | null>(null);
  const deviceCardRefs = useRef<Record<string, HTMLElement | null>>({});
  const iceServersRef = useRef<RTCIceServer[]>(initialIceServers);
  const iceServersPromiseRef = useRef<Promise<void> | null>(null);
  const flightIdRef = useRef(0);
  const impactNonceRef = useRef(0);
  const completionNonceRef = useRef(0);
  const flightTimersRef = useRef<number[]>([]);
  const websocketRef = useRef<WebSocket | null>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const activePeerIdRef = useRef("");
  const pendingCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingTransferRef = useRef<OutgoingTransfer | null>(null);
  const incomingFileRef = useRef<IncomingFile | null>(null);
  const receivedBytesRef = useRef(0);
  const signalHandlerRef = useRef<(message: SignalMessage) => void>(() => undefined);
  const transferHandlerRef = useRef<(channel: RTCDataChannel) => Promise<void>>(async () => undefined);

  const registerDeviceCard = useCallback((id: string, element: HTMLElement | null) => {
    deviceCardRefs.current[id] = element;
  }, []);

  const toggleDeviceKind = useCallback((id: string, currentKind: DeviceKind) => {
    setDeviceKindOverrides((current) => ({
      ...current,
      [id]: currentKind === "mobile" ? "desktop" : "mobile",
    }));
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
      iceServersPromiseRef.current = fetch(`${getSignalHttpUrl()}/ice-servers`, { cache: "no-store" })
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

  const handleChannelMessage = useCallback((event: MessageEvent) => {
    if (typeof event.data !== "string") {
      const currentFile = incomingFileRef.current;
      if (currentFile) {
        currentFile.chunks.push(event.data);
        receivedBytesRef.current += event.data.byteLength;
        setTransferProgress(Math.min(100, Math.round((receivedBytesRef.current / currentFile.size) * 100)));
      }
      return;
    }

    try {
      const message = JSON.parse(event.data);
      if (message.type === "transfer-start") {
        setReceivedTitle(message.title || "Envío");
        setReceivedText(message.text || "");
        setReceivedFiles([]);
        setTransferStatus("Recibiendo contenido directamente del otro dispositivo...");
      } else if (message.type === "file-start") {
        incomingFileRef.current = {
          name: message.name,
          mimeType: message.mimeType || "application/octet-stream",
          size: message.size,
          chunks: [],
        };
        receivedBytesRef.current = 0;
        setTransferProgress(0);
      } else if (message.type === "file-end" && incomingFileRef.current) {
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
        setTransferStatus("Transferencia recibida. El contenido solo está en este navegador.");
      }
    } catch {
      setError("Se recibió un mensaje de transferencia inválido.");
    }
  }, []);

  const wireChannel = useCallback((channel: RTCDataChannel) => {
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = 256 * 1024;
    channel.onopen = () => {
      setConnectionStatus("Conectado directamente");
      const pendingTransfer = pendingTransferRef.current;
      if (pendingTransfer && pendingTransfer.to === activePeerIdRef.current) {
        void transferHandlerRef.current(channel);
      }
    };
    channel.onclose = () => setConnectionStatus("Conexión cerrada");
    channel.onerror = () => setError("Falló el canal de transferencia.");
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

      channel.send(JSON.stringify({ type: "transfer-end" }));
      pendingTransferRef.current = null;
      setTransferProgress(100);
      setTransferStatus("Envío completado directamente al dispositivo.");
    } finally {
      setIsTransferActive(false);
    }
  }, []);

  useEffect(() => {
    transferHandlerRef.current = sendTransfer;
  }, [sendTransfer]);

  const handleSignal = useCallback((message: SignalMessage) => {
    if (message.type === "delivery") {
      if (message.status === "notified") {
        setTransferStatus("El dispositivo está desconectado. Se envió un aviso push; el contenido no se almacena ni se entrega hasta que vuelva a conectarse.");
      } else if (message.status === "offline") {
        setTransferStatus("El dispositivo no está conectado y no tiene push activo.");
      }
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
  }, [createPeer, ensureIceServers, sendSignal]);

  useEffect(() => {
    signalHandlerRef.current = handleSignal;
  }, [handleSignal]);

  useEffect(() => {
    const storedId = localStorage.getItem("sendit-device-id");
    if (storedId) {
      startTransition(() => setSavedId(storedId));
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
    let reconnectTimer: number | undefined;
    let socket: WebSocket;

    const connect = () => {
      if (disposed) return;
      socket = new WebSocket(getSignalWebSocketUrl());
      websocketRef.current = socket;
      socket.onopen = () => {
        socket.send(JSON.stringify({ type: "register", deviceId }));
      };
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data) as SignalMessage;
          if (message.type === "registered") setSignalStatus("En línea para señalización");
          if (message.type === "error") setError("El servidor rechazó la conexión de este dispositivo.");
          signalHandlerRef.current(message);
        } catch {
          setError("El servidor de señalización envió una respuesta inválida.");
        }
      };
      socket.onerror = () => setSignalStatus("Sin conexión de señalización");
      socket.onclose = () => {
        if (disposed) return;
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
  }, [deviceId]);

  const addDevice = () => {
    const id = targetId.trim();
    if (!id || id === deviceId) {
      setError("Introduce el ID de otro dispositivo.");
      return;
    }
    const next = [
      { id, name: deviceName.trim() || `Dispositivo ${knownDevices.length + 1}` },
      ...knownDevices.filter((device) => device.id !== id),
    ];
    setKnownDevices(next);
    localStorage.setItem("sendit-known-devices", JSON.stringify(next));
    setTargetId(id);
    setDeviceName("");
    setError("");
  };

  const generateDeviceId = () => {
    const id = generateReadableId();
    setDeviceId(id);
    setSavedId(id);
    localStorage.setItem("sendit-device-id", id);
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
          impactNonceRef.current += 1;
          const nonce = impactNonceRef.current;
          setDeviceImpact({ deviceId: recipientId, nonce });
          const clearTimer = window.setTimeout(() => {
            setDeviceImpact((current) => current?.nonce === nonce ? null : current);
          }, 720);
          flightTimersRef.current.push(clearTimer);
        }, duration);
        flightTimersRef.current.push(impactTimer);
      }, delay);
      flightTimersRef.current.push(timer);
    }
  }, []);

  useEffect(() => {
    const recipientId = targetId.trim();
    if (transferProgress !== 100 || !recipientId) return;

    completionNonceRef.current += 1;
    const nonce = completionNonceRef.current;
    setCompletionImpact({ deviceId: recipientId, nonce });
    const clearTimer = window.setTimeout(() => {
      setCompletionImpact((current) => current?.nonce === nonce ? null : current);
    }, 600);
    return () => {
      window.clearTimeout(clearTimer);
      setCompletionImpact((current) => current?.nonce === nonce ? null : current);
    };
  }, [targetId, transferProgress]);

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
      setError("Genera primero el ID de este dispositivo.");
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
      to: recipientId,
      title: title.trim() || "Envío",
      text,
      files,
    };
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
      setTransferStatus("Esperando conexión directa. Si el dispositivo está desconectado solo podrá recibir un aviso, no el archivo.");
    } catch (caught) {
      setIsTransferActive(false);
      setIsLargeTransfer(false);
      setError(caught instanceof Error ? caught.message : "No se pudo iniciar el envío.");
    }
  };

  const enableNotifications = async () => {
    try {
      if (!deviceId) {
        throw new Error("Genera primero el ID de este dispositivo.");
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
      setNotificationStatus("Avisos activos en este navegador");
      setError("");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudieron activar los avisos.");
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
          <svg className="wordmark__mark" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path d="M4 12h16M12 4v16" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
            <circle cx="12" cy="12" r="3" fill="currentColor" />
          </svg>
          <span className="wordmark__text">SendIt!</span>
        </span>
        <span className="status" data-live={deviceId ? signalStatus.startsWith("En línea") : false}>
          <span className="status__dot" />
          {deviceId ? signalStatus : "Sin ID"}
        </span>
      </header>

      <div className="app-frame" ref={appContentRef}>
        <div className="ambient-glow" aria-hidden="true" />

        <section className="workspace" data-mobile-tab={mobileTab}>
          <form ref={formRef} onSubmit={startTransfer} className="surface compose reveal reveal--3" data-view="send">
            {knownDevices.length > 0 ? (
              <div className="device-picker" aria-label="Seleccionar dispositivo de destino">
                <span className="field__label">Dispositivo</span>
                <div className="device-picker__track">
                  {knownDevices.map((device) => {
                    const kind = deviceKindOverrides[device.id] ?? detectDeviceKind(device.name);
                    const impacted = deviceImpact?.deviceId === device.id;
                    const completionImpacted = completionImpact?.deviceId === device.id;
                    return (
                      <DeviceCard
                        key={device.id}
                        device={device}
                        kind={kind}
                        active={targetId === device.id}
                        impacted={impacted}
                        impactNonce={impacted ? deviceImpact?.nonce ?? 0 : 0}
                        completionImpacted={completionImpacted}
                        completionNonce={completionImpacted ? completionImpact?.nonce ?? 0 : 0}
                        onSelect={setTargetId}
                        onToggleKind={toggleDeviceKind}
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
              <label className="field__label" htmlFor="title">Título</label>
              <input id="title" className="field__control" value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Título" />
            </div>

            <div className="field">
              <label className="field__label" htmlFor="message">Texto</label>
              <textarea id="message" className="field__control" value={text} onChange={(event) => setText(event.target.value)} rows={5} placeholder="Mensaje" />
            </div>

            <div className="field">
              <span className="field__label">Archivos</span>
              <label className="filepick" htmlFor="files">Archivos</label>
              <input id="files" type="file" multiple className="sr-only" onChange={(event) => setFiles(Array.from(event.target.files || []))} />
              {files.length > 0 ? (
                <ul className="filelist">
                  {files.map((file, index) => (
                    <li key={`${file.name}-${index}`}>
                      <span>{file.name}</span>
                      <span>{(file.size / 1024 / 1024).toFixed(1)} MB</span>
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
              <h2 className="section-title">Dispositivo</h2>
              <span className="device-identity-id" data-empty={!deviceId} aria-label="ID del dispositivo">
                {deviceId || "Sin ID generado"}
              </span>
              <div className="field-row">
                <button type="button" className="btn btn--quiet" onClick={generateDeviceId}>
                  {deviceId ? "Nuevo" : "Generar"}
                </button>
                <button type="button" className="btn btn--quiet" disabled={!deviceId} onClick={() => void navigator.clipboard.writeText(deviceId)}>
                  Copiar
                </button>
              </div>
              {!deviceId && savedId ? (
                <button type="button" className="btn btn--text" onClick={() => setDeviceId(savedId)}>
                  Restaurar
                </button>
              ) : null}
            </div>

            <div className="surface rail__block reveal reveal--5">
              <h2 className="section-title">Destino</h2>
              <div className="field">
                <label className="field__label" htmlFor="device-id">Indicativo</label>
                <input id="device-id" className="field__control field__control--mono" value={targetId} onChange={(event) => setTargetId(event.target.value)} placeholder="otro-dispositivo" />
              </div>
              <div className="field">
                <label className="field__label" htmlFor="device-name">Nombre</label>
                <input id="device-name" className="field__control" value={deviceName} onChange={(event) => setDeviceName(event.target.value)} placeholder="Móvil" />
              </div>
              <button type="button" className="btn btn--quiet btn--block" onClick={addDevice}>Guardar</button>
            </div>

            <div className="surface rail__block reveal reveal--6">
              <h2 className="section-title">Avisos</h2>
              <span className="meta">{notificationStatus}</span>
              <button type="button" className="btn btn--quiet btn--block" onClick={() => void enableNotifications()}>Activar</button>
            </div>
          </aside>
        </section>

        <div className="terminal-shortcuts" aria-label="Atajos de teclado">
          <span><kbd>Ctrl+Enter</kbd> = Enviar</span>
          <span className="terminal-shortcuts__separator" aria-hidden="true">·</span>
          <span><kbd>Esc</kbd> = Limpiar</span>
          <span className="terminal-shortcuts__separator" aria-hidden="true">·</span>
          <span><kbd>P2P</kbd> = Directo</span>
        </div>

        <section
          className={`surface received reveal reveal--7 ${mobileTab === "received" ? "is-mobile-active" : ""}`}
          data-has-content={hasReceived || Boolean(receivedTitle)}
        >
          <div className="compose__head">
            <h2 className="section-title">Recibido</h2>
            {receivedTitle ? <span className="meta">{receivedTitle}</span> : null}
          </div>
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
          {!hasReceived ? <p className="meta">Vacío</p> : null}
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
