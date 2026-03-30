import { useEffect, useRef, useState, useCallback } from "react";
import { predict } from "./classifier.js";

// ── Jutsu Definitions ──────────────────────────────────────────────
const JUTSUS = [
  {
    id: "shadowClone",
    name: "Shadow Clone Jutsu",
    signs: ["Clone"],
    hold: 1500,
    description: "Create copies of yourself to overwhelm the enemy.",
    effect: "clone",
  },
  {
    id: "rasengan",
    name: "Rasengan",
    signs: ["Rasengan"],
    hold: 1500,
    description: "A spinning sphere of pure chakra in your palm.",
    effect: "rasengan",
  },
  {
    id: "fireball",
    name: "Fireball Jutsu",
    signs: ["Horse", "Tiger", "Boar"],
    hold: 1000,
    description: "Fire Style! A massive fireball erupts from your mouth.",
    effect: "fireball",
  },
  {
    id: "chidori",
    name: "Chidori",
    signs: ["Ox", "Hare", "Monkey"],
    hold: 1000,
    description: "One Thousand Birds — lightning concentrated in your hand.",
    effect: "chidori",
  },
];

// ── Hand Connections for drawing ────────────────────────────────────
const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [0, 9], [9, 10], [10, 11], [11, 12],
  [0, 13], [13, 14], [14, 15], [15, 16],
  [0, 17], [17, 18], [18, 19], [19, 20],
  [5, 9], [9, 13], [13, 17],
];

// ── Konoha Spiral SVG ──────────────────────────────────────────────
function KonohaSpiral({ size = 80 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" fill="none">
      <circle cx="50" cy="50" r="45" stroke="#ff6b00" strokeWidth="2" opacity="0.6" />
      <path
        d="M50 15 C65 15, 80 30, 80 50 C80 65, 70 75, 55 75 C42 75, 32 65, 32 52 C32 42, 40 34, 48 34 C55 34, 60 40, 60 48 C60 54, 55 58, 50 58 C46 58, 43 54, 43 50 C43 47, 46 45, 50 45"
        stroke="#ff6b00"
        strokeWidth="2.5"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  );
}

// ── Main App ────────────────────────────────────────────────────────
// Signs available for recording
const RECORD_SIGNS = ["Clone", "Rasengan"];
const TARGET_SAMPLES = 200;

export default function App() {
  const [screen, setScreen] = useState("home"); // home | activation | effect | record
  const [selectedJutsu, setSelectedJutsu] = useState(null);

  // Activation state
  const [currentSign, setCurrentSign] = useState(null);
  const [confidence, setConfidence] = useState(0);
  const [holdProgress, setHoldProgress] = useState(0);
  const [stepIndex, setStepIndex] = useState(0);
  const [stepHoldProgress, setStepHoldProgress] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [debugInfo, setDebugInfo] = useState(null);

  // Record mode state
  const [recActiveSign, setRecActiveSign] = useState(null);
  const [recording, setRecording] = useState(false);
  const [recDataset, setRecDataset] = useState(() => {
    const init = {};
    RECORD_SIGNS.forEach((s) => (init[s] = []));
    return init;
  });
  const [recHandDetected, setRecHandDetected] = useState(false);
  const recLastLandmarksRef = useRef(null);
  const recDatasetRef = useRef(null);
  const handLandmarksRef = useRef(null); // live hand position for effects

  // Refs
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const effectCanvasRef = useRef(null);
  const particleCanvasRef = useRef(null);
  const animFrameRef = useRef(null);
  const handsRef = useRef(null);
  const segRef = useRef(null);
  const segCanvasRef = useRef(null);

  // Sign detection refs
  const holdStartRef = useRef(null);
  const stepIndexRef = useRef(0);
  const stepHoldStartRef = useRef(null);
  const screenRef = useRef(screen);
  const selectedJutsuRef = useRef(selectedJutsu);
  const videoStreamRef = useRef(null);
  const cameraOnRef = useRef(false);
  const visScreenRef = useRef(null);

  // Keep refs in sync
  useEffect(() => { screenRef.current = screen; }, [screen]);
  useEffect(() => { selectedJutsuRef.current = selectedJutsu; }, [selectedJutsu]);
  useEffect(() => { cameraOnRef.current = cameraOn; }, [cameraOn]);
  useEffect(() => { recDatasetRef.current = recDataset; }, [recDataset]);

  // ── Camera helpers ─────────────────────────────────────────────────
  async function startCamera() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480, facingMode: "user" },
      });
      videoRef.current.srcObject = stream;
      videoStreamRef.current = stream;
      await videoRef.current.play();
    } catch (e) {
      console.error("Failed to start camera:", e);
    }
  }

  function stopCamera() {
    if (videoStreamRef.current) {
      videoStreamRef.current.getTracks().forEach((t) => t.stop());
      videoStreamRef.current = null;
    }
    if (videoRef.current) videoRef.current.srcObject = null;
  }

  // ── Recording Loop ────────────────────────────────────────────────
  useEffect(() => {
    if (!recording || !recActiveSign) return;
    function normalizeLandmarks(landmarks) {
      const wrist = landmarks[0];
      const shifted = landmarks.map((lm) => ({
        x: lm.x - wrist.x, y: lm.y - wrist.y, z: lm.z - wrist.z,
      }));
      const maxDist = Math.max(
        ...shifted.map((lm) => Math.sqrt(lm.x ** 2 + lm.y ** 2 + lm.z ** 2)), 1e-6
      );
      return shifted.map((lm) => ({
        x: lm.x / maxDist, y: lm.y / maxDist, z: lm.z / maxDist,
      }));
    }
    const interval = setInterval(() => {
      const lm = recLastLandmarksRef.current;
      const current = recDatasetRef.current;
      if (!lm || current[recActiveSign].length >= TARGET_SAMPLES) {
        if (current[recActiveSign].length >= TARGET_SAMPLES) setRecording(false);
        return;
      }
      const normalized = normalizeLandmarks(lm);
      setRecDataset((prev) => ({
        ...prev,
        [recActiveSign]: [...prev[recActiveSign], normalized],
      }));
    }, 80);
    return () => clearInterval(interval);
  }, [recording, recActiveSign]);

  // ── MediaPipe Setup ───────────────────────────────────────────────
  useEffect(() => {
    const loadScript = (src) =>
      new Promise((resolve, reject) => {
        if (document.querySelector(`script[src="${src}"]`)) { resolve(); return; }
        const s = document.createElement("script");
        s.src = src;
        s.crossOrigin = "anonymous";
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });

    async function init() {
      await loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/hands.min.js");
      await loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/camera_utils@0.3.1675466862/camera_utils.min.js");
      await loadScript("https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1628007100/selfie_segmentation.js");

      const video = videoRef.current;

      // Init Hands
      const hands = new window.Hands({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/hands@0.4.1675469240/${file}`,
      });
      hands.setOptions({
        maxNumHands: 2,
        modelComplexity: 1,
        minDetectionConfidence: 0.7,
        minTrackingConfidence: 0.5,
      });

      hands.onResults((results) => {
        const currentScreen = screenRef.current;

        // Effect mode: just store hand landmarks for rasengan tracking
        if (currentScreen === "effect") {
          if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
            handLandmarksRef.current = results.multiHandLandmarks[0];
          } else {
            handLandmarksRef.current = null;
          }
          return;
        }

        // Record mode: just capture landmarks and draw
        if (currentScreen === "record") {
          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext("2d");
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
            setRecHandDetected(true);
            for (const landmarks of results.multiHandLandmarks) {
              recLastLandmarksRef.current = landmarks;
              drawLandmarks(ctx, landmarks, canvas.width, canvas.height);
            }
          } else {
            setRecHandDetected(false);
            recLastLandmarksRef.current = null;
          }
          return;
        }

        // Activation mode: classify + detect
        if (currentScreen !== "activation" || !cameraOnRef.current) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext("2d");
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
          for (const landmarks of results.multiHandLandmarks) {
            drawLandmarks(ctx, landmarks, canvas.width, canvas.height);
          }
          const jutsu = selectedJutsuRef.current;
          const allowedSigns = jutsu ? jutsu.signs : undefined;
          const result = predict(results.multiHandLandmarks[0], allowedSigns);
          setCurrentSign(result.sign);
          setConfidence(result.confidence);
          setDebugInfo({
            top3: result.top3,
            nearestDist: result.nearestDist,
            sampleCounts: result.sampleCounts,
          });
          processDetection(result.sign, result.confidence);
        } else {
          setCurrentSign(null);
          setConfidence(0);
          setDebugInfo(null);
          holdStartRef.current = null;
          stepHoldStartRef.current = null;
          setHoldProgress(0);
          setStepHoldProgress(0);
        }
      });

      handsRef.current = hands;

      // Init Selfie Segmentation
      const seg = new window.SelfieSegmentation({
        locateFile: (file) =>
          `https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1628007100/${file}`,
      });
      seg.setOptions({ modelSelection: 1 });
      seg.onResults((results) => {
        const off = segCanvasRef.current;
        if (!off) return;
        const ctx = off.getContext("2d");
        off.width = results.image.width;
        off.height = results.image.height;
        ctx.clearRect(0, 0, off.width, off.height);
        ctx.drawImage(results.segmentationMask, 0, 0, off.width, off.height);
        ctx.globalCompositeOperation = "source-in";
        ctx.drawImage(results.image, 0, 0, off.width, off.height);
        ctx.globalCompositeOperation = "source-over";
      });
      segRef.current = seg;
      segCanvasRef.current = document.createElement("canvas");

      const detect = async () => {
        if (video.readyState >= 2) {
          const currentScreen = screenRef.current;
          // Clone effect: use segmentation instead of hands
          if (currentScreen === "effect" && selectedJutsuRef.current?.effect === "clone" && segRef.current) {
            try { await segRef.current.send({ image: video }); } catch {}
          } else if (currentScreen === "record" || currentScreen === "effect" || (cameraOnRef.current && currentScreen === "activation")) {
            if (handsRef.current) {
              try { await handsRef.current.send({ image: video }); } catch {}
            }
          }
        }
        animFrameRef.current = requestAnimationFrame(detect);
      };
      detect();
    }

    init().catch(console.error);
    return () => {
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, []);

  // ── Page Visibility API ───────────────────────────────────────────
  useEffect(() => {
    const handler = () => {
      if (document.hidden) {
        visScreenRef.current = screenRef.current;
        stopCamera();
      } else {
        const wasScreen = visScreenRef.current;
        if (wasScreen === "activation" || wasScreen === "effect" || wasScreen === "record") {
          if (wasScreen === "activation" && !cameraOnRef.current) return;
          startCamera();
        }
      }
    };
    document.addEventListener("visibilitychange", handler);
    return () => document.removeEventListener("visibilitychange", handler);
  }, []);

  // ── Landmark Drawing ──────────────────────────────────────────────
  function drawLandmarks(ctx, landmarks, w, h) {
    ctx.strokeStyle = "rgba(255, 107, 0, 0.7)";
    ctx.lineWidth = 2;
    for (const [i, j] of HAND_CONNECTIONS) {
      const a = landmarks[i];
      const b = landmarks[j];
      ctx.beginPath();
      ctx.moveTo(a.x * w, a.y * h);
      ctx.lineTo(b.x * w, b.y * h);
      ctx.stroke();
    }
    for (const lm of landmarks) {
      ctx.fillStyle = "#ff6b00";
      ctx.beginPath();
      ctx.arc(lm.x * w, lm.y * h, 3, 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  // ── Sign Detection Logic ──────────────────────────────────────────
  function processDetection(sign, conf) {
    const jutsu = selectedJutsuRef.current;
    if (!jutsu || conf < 0.8) {
      holdStartRef.current = null;
      stepHoldStartRef.current = null;
      setHoldProgress(0);
      setStepHoldProgress(0);
      return;
    }

    const now = Date.now();
    const isMulti = jutsu.signs.length > 1;

    if (!isMulti) {
      // Single-sign jutsu
      if (sign === jutsu.signs[0]) {
        if (!holdStartRef.current) holdStartRef.current = now;
        const elapsed = now - holdStartRef.current;
        const progress = Math.min(elapsed / jutsu.hold, 1);
        setHoldProgress(progress);
        if (elapsed >= jutsu.hold) {
          triggerEffect(jutsu);
        }
      } else {
        holdStartRef.current = null;
        setHoldProgress(0);
      }
    } else {
      // Multi-sign jutsu
      const currentStep = stepIndexRef.current;
      const requiredSign = jutsu.signs[currentStep];

      if (sign === requiredSign) {
        if (!stepHoldStartRef.current) stepHoldStartRef.current = now;
        const elapsed = now - stepHoldStartRef.current;
        const progress = Math.min(elapsed / jutsu.hold, 1);
        setStepHoldProgress(progress);
        if (elapsed >= jutsu.hold) {
          const nextStep = currentStep + 1;
          if (nextStep >= jutsu.signs.length) {
            triggerEffect(jutsu);
          } else {
            stepIndexRef.current = nextStep;
            setStepIndex(nextStep);
            stepHoldStartRef.current = null;
            setStepHoldProgress(0);
          }
        }
      } else {
        stepHoldStartRef.current = null;
        setStepHoldProgress(0);
      }
    }
  }

  // ── Trigger Effect ────────────────────────────────────────────────
  const triggerEffect = useCallback((jutsu) => {
    holdStartRef.current = null;
    stepHoldStartRef.current = null;
    stepIndexRef.current = 0;
    setHoldProgress(0);
    setStepHoldProgress(0);
    setStepIndex(0);

    setScreen("effect");

    setTimeout(() => {
      setScreen("home");
      setSelectedJutsu(null);
      stopCamera();
    }, 20000);
  }, []);

  // ── Select Jutsu & Enter Activation ───────────────────────────────
  const selectJutsu = useCallback(async (jutsu) => {
    setSelectedJutsu(jutsu);
    setStepIndex(0);
    stepIndexRef.current = 0;
    setHoldProgress(0);
    setStepHoldProgress(0);
    holdStartRef.current = null;
    stepHoldStartRef.current = null;
    setCameraOn(true);
    setCurrentSign(null);
    setConfidence(0);
    setDebugInfo(null);
    await startCamera();
    setScreen("activation");
  }, []);

  const toggleCamera = useCallback(async () => {
    if (cameraOn) {
      stopCamera();
      setCameraOn(false);
      setCurrentSign(null);
      setConfidence(0);
      holdStartRef.current = null;
      stepHoldStartRef.current = null;
      setHoldProgress(0);
      setStepHoldProgress(0);
    } else {
      await startCamera();
      setCameraOn(true);
    }
  }, [cameraOn]);

  const goHome = useCallback(() => {
    setScreen("home");
    setSelectedJutsu(null);
    setStepIndex(0);
    stepIndexRef.current = 0;
    holdStartRef.current = null;
    stepHoldStartRef.current = null;
    setHoldProgress(0);
    setStepHoldProgress(0);
    setCurrentSign(null);
    setConfidence(0);
    setDebugInfo(null);
    stopCamera();
  }, []);

  // ── Particle Background (home screen) ─────────────────────────────
  useEffect(() => {
    if (screen !== "home") return;
    const canvas = particleCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const particles = [];
    for (let i = 0; i < 60; i++) {
      particles.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        vx: (Math.random() - 0.5) * 0.5,
        vy: -(Math.random() * 0.8 + 0.2),
        size: Math.random() * 3 + 1,
        color: Math.random() > 0.5 ? "#ff6b00" : "#cc0000",
        alpha: Math.random() * 0.6 + 0.2,
        life: Math.random(),
      });
    }

    let raf;
    const animate = () => {
      ctx.fillStyle = "rgba(0, 0, 0, 0.08)";
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      for (const p of particles) {
        p.x += p.vx;
        p.y += p.vy;
        p.life -= 0.002;

        if (p.y < -10 || p.life <= 0) {
          p.x = Math.random() * canvas.width;
          p.y = canvas.height + 10;
          p.life = 1;
          p.alpha = Math.random() * 0.6 + 0.2;
        }

        ctx.globalAlpha = p.alpha * p.life;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(animate);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [screen]);

  // ── Effect Renderers ──────────────────────────────────────────────
  useEffect(() => {
    if (screen !== "effect" || !selectedJutsu) return;
    const canvas = effectCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    const W = canvas.width;
    const H = canvas.height;
    const startTime = Date.now();
    let raf;

    if (selectedJutsu.effect === "clone") {
      // Shadow Clone: live webcam + live segmentation cutouts on sides
      const animate = () => {
        const elapsed = Date.now() - startTime;
        ctx.clearRect(0, 0, W, H);

        // White flash at start
        if (elapsed < 300) {
          const flashAlpha = 1 - elapsed / 300;
          ctx.fillStyle = "#000";
          ctx.fillRect(0, 0, W, H);
          ctx.fillStyle = `rgba(255,255,255,${flashAlpha})`;
          ctx.fillRect(0, 0, W, H);
          raf = requestAnimationFrame(animate);
          return;
        }

        // Dark background
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);

        // Draw live webcam fullscreen (mirrored) as background
        const video = videoRef.current;
        if (video && video.readyState >= 2) {
          ctx.save();
          ctx.translate(W, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(video, 0, 0, W, H);
          ctx.restore();
        }

        // Draw 2 live body cutouts from segmentation
        const segCanvas = segCanvasRef.current;
        if (segCanvas && segCanvas.width > 0 && segCanvas.height > 0) {
          const srcW = segCanvas.width;
          const srcH = segCanvas.height;
          const drawH = H;
          const drawW = (srcW / srcH) * drawH;

          // Left clone: offset -25% of W
          ctx.save();
          ctx.globalAlpha = 0.7;
          const leftX = W / 2 - 0.25 * W - drawW / 2;
          ctx.translate(leftX + drawW, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(segCanvas, 0, 0, drawW, drawH);
          ctx.restore();

          // Right clone: offset +25% of W
          ctx.save();
          ctx.globalAlpha = 0.7;
          const rightX = W / 2 + 0.25 * W - drawW / 2;
          ctx.translate(rightX + drawW, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(segCanvas, 0, 0, drawW, drawH);
          ctx.restore();
        }

        // "SHADOW CLONE JUTSU" text — appears after 500ms
        if (elapsed > 500) {
          const textAlpha = Math.min(1, (elapsed - 500) / 400);
          ctx.save();
          ctx.globalAlpha = textAlpha;
          ctx.fillStyle = "#fff";
          ctx.font = `bold ${Math.min(56, W / 16)}px Cinzel, serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.shadowColor = "rgba(100,180,255,0.9)";
          ctx.shadowBlur = 40;
          ctx.fillText("SHADOW CLONE JUTSU", W / 2, H * 0.12);
          ctx.shadowBlur = 0;
          ctx.restore();
        }

        raf = requestAnimationFrame(animate);
      };
      animate();
    } else if (selectedJutsu.effect === "rasengan") {
      // Rasengan: live webcam + spinning ball on palm
      const rasenganParticles = [];
      for (let i = 0; i < 40; i++) {
        rasenganParticles.push({
          angle: Math.random() * Math.PI * 2,
          speed: Math.random() * 2 + 1,
          dist: 0,
          size: Math.random() * 2.5 + 1,
          life: 1,
          maxDist: Math.random() * 60 + 30,
        });
      }

      const animate = () => {
        const elapsed = Date.now() - startTime;
        ctx.clearRect(0, 0, W, H);

        // Draw live webcam (mirrored)
        const video = videoRef.current;
        if (video && video.readyState >= 2) {
          ctx.save();
          ctx.translate(W, 0);
          ctx.scale(-1, 1);
          ctx.drawImage(video, 0, 0, W, H);
          ctx.restore();
        }

        // Slight blue tint on entire frame
        ctx.fillStyle = "rgba(0, 40, 120, 0.15)";
        ctx.fillRect(0, 0, W, H);

        // Find palm center from landmarks (landmark 9 = middle finger base, good palm center)
        const lm = handLandmarksRef.current;
        // Mirror X since video is mirrored
        const palmX = lm ? (1 - lm[9].x) * W : W / 2;
        const palmY = lm ? lm[9].y * H : H / 2;

        const baseRadius = 100;
        const pulse = baseRadius + Math.sin(elapsed * 0.008) * 6;
        const rotation = elapsed * 0.006;

        // Outer glow
        const outerGlow = ctx.createRadialGradient(palmX, palmY, 0, palmX, palmY, pulse * 2.5);
        outerGlow.addColorStop(0, "rgba(100,180,255,0.3)");
        outerGlow.addColorStop(0.5, "rgba(50,120,255,0.1)");
        outerGlow.addColorStop(1, "transparent");
        ctx.fillStyle = outerGlow;
        ctx.beginPath();
        ctx.arc(palmX, palmY, pulse * 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Spinning spiral arms
        const arms = 6;
        for (let a = 0; a < arms; a++) {
          const armAngle = (a / arms) * Math.PI * 2 + rotation;
          ctx.beginPath();
          ctx.strokeStyle = `rgba(180, 220, 255, ${0.5 + 0.3 * Math.sin(elapsed * 0.01 + a)})`;
          ctx.lineWidth = 2;
          for (let r = 0; r < pulse; r += 1.5) {
            const spiralAngle = armAngle + r * 0.08;
            const x = palmX + Math.cos(spiralAngle) * r;
            const y = palmY + Math.sin(spiralAngle) * r;
            if (r === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        // Core glow ball
        const coreGlow = ctx.createRadialGradient(palmX, palmY, 0, palmX, palmY, pulse * 0.7);
        coreGlow.addColorStop(0, "rgba(255,255,255,0.95)");
        coreGlow.addColorStop(0.4, "rgba(150,200,255,0.7)");
        coreGlow.addColorStop(1, "transparent");
        ctx.fillStyle = coreGlow;
        ctx.beginPath();
        ctx.arc(palmX, palmY, pulse * 0.7, 0, Math.PI * 2);
        ctx.fill();

        // Energy particles radiating outward
        for (const p of rasenganParticles) {
          p.dist += p.speed;
          p.life = 1 - p.dist / p.maxDist;
          if (p.dist >= p.maxDist) {
            p.dist = 0;
            p.life = 1;
            p.angle = Math.random() * Math.PI * 2;
            p.maxDist = Math.random() * 60 + 30;
          }
          const px = palmX + Math.cos(p.angle) * (pulse * 0.5 + p.dist);
          const py = palmY + Math.sin(p.angle) * (pulse * 0.5 + p.dist);
          ctx.globalAlpha = p.life * 0.8;
          ctx.fillStyle = `rgba(${150 + Math.random() * 50}, ${200 + Math.random() * 55}, 255, 1)`;
          ctx.beginPath();
          ctx.arc(px, py, p.size * p.life, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // "RASENGAN" text at bottom
        if (elapsed > 300) {
          const textAlpha = Math.min(1, (elapsed - 300) / 400);
          ctx.globalAlpha = textAlpha;
          ctx.fillStyle = "#8ac4ff";
          ctx.font = "bold 52px Cinzel, serif";
          ctx.textAlign = "center";
          ctx.shadowColor = "rgba(100,180,255,0.9)";
          ctx.shadowBlur = 30;
          ctx.fillText("RASENGAN", W / 2, H - 60);
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 1;
        }

        raf = requestAnimationFrame(animate);
      };
      animate();
    } else if (selectedJutsu.effect === "fireball") {
      // Fireball: particles + shake
      const fireParticles = [];
      for (let i = 0; i < 200; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = Math.random() * 6 + 2;
        fireParticles.push({
          x: W / 2,
          y: H / 2,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          size: Math.random() * 6 + 2,
          color: ["#ff6b00", "#cc0000", "#ffaa00"][Math.floor(Math.random() * 3)],
          life: 1,
          decay: Math.random() * 0.015 + 0.008,
          gravity: 0.05,
        });
      }

      const container = document.getElementById("effect-container");
      if (container) container.style.animation = "shake 0.1s linear infinite";
      setTimeout(() => {
        if (container) container.style.animation = "";
      }, 1000);

      const animate = () => {
        ctx.fillStyle = "rgba(0,0,0,0.15)";
        ctx.fillRect(0, 0, W, H);

        for (const p of fireParticles) {
          p.x += p.vx;
          p.y += p.vy;
          p.vy += p.gravity;
          p.life -= p.decay;

          if (p.life > 0) {
            ctx.globalAlpha = p.life;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.globalAlpha = 1;

        // Text
        ctx.fillStyle = "#ff6b00";
        ctx.font = "bold 44px Cinzel, serif";
        ctx.textAlign = "center";
        ctx.shadowColor = "rgba(255,107,0,0.8)";
        ctx.shadowBlur = 20;
        ctx.fillText("FIRE STYLE: FIREBALL JUTSU", W / 2, H / 2);
        ctx.shadowBlur = 0;

        raf = requestAnimationFrame(animate);
      };
      animate();
    } else if (selectedJutsu.effect === "chidori") {
      // Chidori: lightning bolts + flash
      const flashEl = document.getElementById("chidori-flash");

      const animate = () => {
        ctx.fillStyle = "#000";
        ctx.fillRect(0, 0, W, H);

        // Draw 6-8 lightning bolts
        const boltCount = 6 + Math.floor(Math.random() * 3);
        for (let b = 0; b < boltCount; b++) {
          const startX = Math.random() * W;
          const startY = Math.random() * H * 0.2;
          const endX = W / 2 + (Math.random() - 0.5) * W * 0.4;
          const endY = H / 2 + (Math.random() - 0.5) * H * 0.3;

          const segments = 12 + Math.floor(Math.random() * 8);
          const points = [{ x: startX, y: startY }];
          for (let i = 1; i <= segments; i++) {
            const t = i / segments;
            points.push({
              x: startX + (endX - startX) * t + (Math.random() - 0.5) * 60,
              y: startY + (endY - startY) * t + (Math.random() - 0.5) * 30,
            });
          }

          // Outer glow
          ctx.strokeStyle = "rgba(80,140,255,0.15)";
          ctx.lineWidth = 20;
          ctx.beginPath();
          ctx.moveTo(points[0].x, points[0].y);
          for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
          ctx.stroke();

          // Blue glow
          ctx.strokeStyle = "rgba(100,160,255,0.4)";
          ctx.lineWidth = 10;
          ctx.beginPath();
          ctx.moveTo(points[0].x, points[0].y);
          for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
          ctx.stroke();

          // White core
          ctx.strokeStyle = "rgba(255,255,255,0.9)";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(points[0].x, points[0].y);
          for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
          ctx.stroke();
        }

        // Text
        ctx.fillStyle = "#8ac4ff";
        ctx.font = "bold 64px Cinzel, serif";
        ctx.textAlign = "center";
        ctx.shadowColor = "rgba(100,160,255,0.9)";
        ctx.shadowBlur = 40;
        ctx.fillText("CHIDORI", W / 2, H / 2 + 20);
        ctx.shadowBlur = 0;

        raf = requestAnimationFrame(animate);
      };
      animate();

      // Flash every 300ms
      const flashInterval = setInterval(() => {
        if (flashEl) {
          flashEl.style.opacity = "0.3";
          setTimeout(() => { if (flashEl) flashEl.style.opacity = "0"; }, 100);
        }
      }, 300);

      return () => {
        cancelAnimationFrame(raf);
        clearInterval(flashInterval);
      };
    }

    return () => { cancelAnimationFrame(raf); };
  }, [screen, selectedJutsu]);

  // ── RENDER ────────────────────────────────────────────────────────
  const isMulti = selectedJutsu && selectedJutsu.signs.length > 1;

  return (
    <div style={styles.rootContainer}>
      {/* Persistent video element — always in DOM for MediaPipe */}
      <video
        ref={videoRef}
        style={{
          ...styles.fullVideo,
          display: screen === "record" || (screen === "activation" && cameraOn) ? "block" : "none",
        }}
        playsInline
        muted
      />
      {/* Persistent landmark canvas */}
      <canvas
        ref={canvasRef}
        style={{
          ...styles.fullCanvas,
          display: screen === "record" || (screen === "activation" && cameraOn) ? "block" : "none",
        }}
      />

      {/* ── HOME SCREEN ────────────────────────────────── */}
      {screen === "home" && (
        <>
          <canvas ref={particleCanvasRef} style={styles.particleCanvas} />
          <div style={styles.homeContent}>
            <div style={styles.logoArea}>
              <KonohaSpiral size={80} />
              <h1 style={styles.mainTitle}>JUTSU ACTIVATOR</h1>
              <p style={styles.subtitle}>Perform the hand signs. Unleash the jutsu.</p>
            </div>
            <div style={styles.jutsuGrid}>
              {JUTSUS.map((jutsu) => (
                <button
                  key={jutsu.id}
                  style={styles.jutsuCard}
                  onClick={() => selectJutsu(jutsu)}
                  onMouseEnter={(e) => {
                    e.currentTarget.style.transform = "translateY(-4px)";
                    e.currentTarget.style.boxShadow = "0 0 20px rgba(255,107,0,0.5), 0 0 40px rgba(255,107,0,0.2)";
                  }}
                  onMouseLeave={(e) => {
                    e.currentTarget.style.transform = "translateY(0)";
                    e.currentTarget.style.boxShadow = "0 0 8px rgba(255,107,0,0.2), 0 0 20px rgba(255,107,0,0.05)";
                  }}
                >
                  <div style={styles.cardName}>{jutsu.name}</div>
                  <div style={styles.cardSigns}>
                    {jutsu.signs.join(" → ")}
                  </div>
                  <div style={styles.cardDesc}>{jutsu.description}</div>
                </button>
              ))}
            </div>
            <button
              onClick={async () => {
                await startCamera();
                setCameraOn(true);
                setScreen("record");
              }}
              style={styles.recordModeBtn}
            >
              Record Mode
            </button>
          </div>
        </>
      )}

      {/* ── RECORD SCREEN ────────────────────────────────── */}
      {screen === "record" && (
        <>
          {/* Back button */}
          <button onClick={() => { setRecording(false); setRecActiveSign(null); goHome(); }} style={styles.backBtn}>
            ← Back
          </button>

          <div style={styles.recTitle}>RECORD MODE</div>

          {/* Status */}
          <div style={styles.recStatus}>
            <span style={{ color: recHandDetected ? "#00ff88" : "#666" }}>
              {recHandDetected ? "Hand Detected" : "No Hand"}
            </span>
            {recording && <span style={{ color: "#ff2222", animation: "blink 1s step-end infinite" }}>● REC</span>}
          </div>

          {/* Sign buttons */}
          <div style={styles.recPanel}>
            {RECORD_SIGNS.map((sign) => {
              const count = recDataset[sign].length;
              const pct = Math.round((count / TARGET_SAMPLES) * 100);
              const isActive = recActiveSign === sign;
              const isDone = count >= TARGET_SAMPLES;
              return (
                <button
                  key={sign}
                  onClick={() => { setRecActiveSign(sign); setRecording(false); }}
                  style={{
                    ...styles.recSignBtn,
                    borderColor: isDone ? "#00ff88" : isActive ? "#ff6b00" : "rgba(255,255,255,0.2)",
                    background: isActive ? "rgba(255,107,0,0.1)" : "rgba(0,0,0,0.6)",
                  }}
                >
                  <div style={{ color: isDone ? "#00ff88" : isActive ? "#ff6b00" : "#aaa", fontSize: 16, fontWeight: 700 }}>{sign}</div>
                  <div style={styles.recProgressBg}>
                    <div style={{ ...styles.recProgressFill, width: `${pct}%`, background: isDone ? "#00ff88" : "#ff6b00" }} />
                  </div>
                  <div style={{ color: "#666", fontSize: 11 }}>{count}/{TARGET_SAMPLES}</div>
                </button>
              );
            })}
          </div>

          {/* Controls */}
          <div style={styles.recControls}>
            {recActiveSign && (
              <>
                <span style={{ color: "#aaa", fontSize: 13, fontFamily: "'Courier New', monospace" }}>
                  Selected: <strong style={{ color: "#ff6b00" }}>{recActiveSign}</strong>
                </span>
                <button
                  onClick={() => setRecording(true)}
                  disabled={recording || recDataset[recActiveSign].length >= TARGET_SAMPLES}
                  style={{
                    ...styles.recCtrlBtn,
                    background: recording ? "#333" : "#ff6b00",
                    color: recording ? "#666" : "#000",
                  }}
                >
                  {recording ? "Recording..." : recDataset[recActiveSign].length >= TARGET_SAMPLES ? "Done" : "Record"}
                </button>
                <button
                  onClick={() => { setRecording(false); setRecDataset((prev) => ({ ...prev, [recActiveSign]: [] })); }}
                  style={{ ...styles.recCtrlBtn, background: "#331111", color: "#ff4444" }}
                >
                  Reset
                </button>
              </>
            )}
            <button
              onClick={() => {
                const blob = new Blob([JSON.stringify(recDataset, null, 2)], { type: "application/json" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "recorded_signs.json";
                a.click();
                URL.revokeObjectURL(url);
                setRecording(false);
                setRecActiveSign(null);
                goHome();
              }}
              disabled={RECORD_SIGNS.every((s) => recDataset[s].length === 0)}
              style={{
                ...styles.recCtrlBtn,
                background: RECORD_SIGNS.some((s) => recDataset[s].length > 0) ? "#00ff88" : "#1a1a1a",
                color: RECORD_SIGNS.some((s) => recDataset[s].length > 0) ? "#000" : "#444",
                marginLeft: "auto",
              }}
            >
              Export JSON
            </button>
          </div>
        </>
      )}

      {/* ── ACTIVATION SCREEN ──────────────────────────── */}
      {screen === "activation" && (
        <>
          {/* Dark placeholder when camera is off */}
          {!cameraOn && (
            <div style={styles.cameraOffPlaceholder}>
              <div style={styles.cameraOffIcon}>Camera Off</div>
            </div>
          )}

          {/* Back button */}
          <button onClick={goHome} style={styles.backBtn}>
            ← Back
          </button>

          {/* Camera toggle button */}
          <button onClick={toggleCamera} style={styles.cameraToggleBtn}>
            {cameraOn ? "Cam ON" : "Cam OFF"}
          </button>

          {/* Detected sign display */}
          {currentSign && (
            <div style={styles.signDisplay}>
              <div style={styles.signDisplayText}>{currentSign}</div>
              <div style={styles.signDisplayConf}>{Math.round(confidence * 100)}%</div>
            </div>
          )}

          {/* Jutsu name */}
          <div style={styles.jutsuNameOverlay}>
            {selectedJutsu?.name}
          </div>

          {/* Single-sign: circular progress ring */}
          {!isMulti && (
            <div style={styles.progressRingContainer}>
              <svg width="160" height="160" viewBox="0 0 160 160">
                <circle cx="80" cy="80" r="70" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="6" />
                <circle
                  cx="80" cy="80" r="70"
                  fill="none"
                  stroke="#ff6b00"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 70}
                  strokeDashoffset={2 * Math.PI * 70 * (1 - holdProgress)}
                  transform="rotate(-90 80 80)"
                  style={{ transition: "stroke-dashoffset 0.1s" }}
                />
              </svg>
              <div style={styles.progressRingLabel}>
                {Math.round(holdProgress * 100)}%
              </div>
            </div>
          )}

          {/* Multi-sign: step indicators */}
          {isMulti && (
            <div style={styles.stepRow}>
              {selectedJutsu.signs.map((sign, i) => {
                const completed = i < stepIndex;
                const active = i === stepIndex;
                return (
                  <div key={i} style={{
                    ...styles.stepCell,
                    borderColor: completed ? "#00ff88" : active ? "#ff6b00" : "rgba(255,255,255,0.2)",
                    background: completed ? "rgba(0,255,136,0.15)" : active ? "rgba(255,107,0,0.1)" : "rgba(0,0,0,0.6)",
                  }}>
                    <div style={{ color: completed ? "#00ff88" : active ? "#ff6b00" : "#666", fontSize: 14, fontWeight: 700 }}>
                      {completed ? "✓" : sign}
                    </div>
                    {active && (
                      <div style={styles.stepProgressBg}>
                        <div style={{ ...styles.stepProgressFill, width: `${stepHoldProgress * 100}%` }} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Debug panel */}
          {debugInfo && debugInfo.top3 && cameraOn && (
            <div style={styles.debugPanel}>
              <div style={styles.debugTitle}>DEBUG</div>
              <div style={styles.debugSection}>
                <div style={styles.debugLabel}>Top Predictions</div>
                {debugInfo.top3.map((entry, i) => (
                  <div key={entry.sign} style={styles.debugRow}>
                    <span style={{
                      color: i === 0 ? "#ff6b00" : "rgba(255,255,255,0.5)",
                      fontWeight: i === 0 ? 700 : 400,
                    }}>
                      {i + 1}. {entry.sign}
                    </span>
                    <span style={{
                      color: i === 0 ? "#ff6b00" : "rgba(255,255,255,0.4)",
                    }}>
                      {Math.round(entry.confidence * 100)}%
                    </span>
                  </div>
                ))}
              </div>
              <div style={styles.debugSection}>
                <div style={styles.debugLabel}>Nearest Distance</div>
                <div style={{ color: "#8ac4ff", fontSize: 13 }}>
                  {debugInfo.nearestDist.toFixed(4)}
                </div>
              </div>
              <div style={styles.debugSection}>
                <div style={styles.debugLabel}>Training Samples</div>
                {Object.entries(debugInfo.sampleCounts).map(([sign, count]) => (
                  <div key={sign} style={styles.debugRow}>
                    <span style={{ color: "rgba(255,255,255,0.5)" }}>{sign}</span>
                    <span style={{ color: "rgba(255,255,255,0.4)" }}>{count}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      )}

      {/* ── EFFECT SCREEN ──────────────────────────────── */}
      {screen === "effect" && (
        <div id="effect-container" style={styles.effectOverlay}>
          <canvas ref={effectCanvasRef} style={styles.effectCanvas} />
          {selectedJutsu?.effect === "chidori" && (
            <div id="chidori-flash" style={styles.chidoriFlash} />
          )}
        </div>
      )}
    </div>
  );
}

// ── Styles ──────────────────────────────────────────────────────────
const styles = {
  rootContainer: {
    position: "relative",
    width: "100vw",
    height: "100vh",
    background: "#000",
    overflow: "hidden",
  },
  // Home
  particleCanvas: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    zIndex: 0,
  },
  homeContent: {
    position: "relative",
    zIndex: 1,
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    height: "100%",
    padding: 20,
    gap: 40,
  },
  logoArea: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 12,
    animation: "fadeIn 1s ease-out",
  },
  mainTitle: {
    margin: 0,
    fontSize: 48,
    fontWeight: 900,
    color: "#ff6b00",
    letterSpacing: 6,
    textShadow: "0 0 30px rgba(255,107,0,0.5), 0 0 60px rgba(255,107,0,0.2)",
    fontFamily: "'Cinzel', serif",
    textAlign: "center",
  },
  subtitle: {
    color: "rgba(255,255,255,0.4)",
    fontSize: 14,
    letterSpacing: 3,
    fontFamily: "'Cinzel', serif",
  },
  jutsuGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(2, 1fr)",
    gap: 16,
    maxWidth: 650,
    width: "100%",
    animation: "fadeIn 1s ease-out 0.3s both",
  },
  jutsuCard: {
    background: "rgba(20, 12, 5, 0.8)",
    border: "1px solid rgba(255, 107, 0, 0.3)",
    borderRadius: 12,
    padding: "24px 20px",
    cursor: "pointer",
    textAlign: "left",
    fontFamily: "'Cinzel', serif",
    transition: "all 0.3s ease",
    boxShadow: "0 0 8px rgba(255,107,0,0.2), 0 0 20px rgba(255,107,0,0.05)",
    animation: "glow-pulse 3s ease-in-out infinite",
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  cardName: {
    color: "#ff6b00",
    fontSize: 18,
    fontWeight: 700,
    letterSpacing: 1,
  },
  cardSigns: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 12,
    letterSpacing: 2,
    textTransform: "uppercase",
  },
  cardDesc: {
    color: "rgba(255,255,255,0.35)",
    fontSize: 12,
    lineHeight: 1.4,
  },

  // Activation
  fullVideo: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    objectFit: "cover",
    transform: "scaleX(-1)",
  },
  fullCanvas: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    transform: "scaleX(-1)",
    pointerEvents: "none",
  },
  cameraOffPlaceholder: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    background: "#111",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    zIndex: 1,
  },
  cameraOffIcon: {
    color: "rgba(255,255,255,0.2)",
    fontSize: 24,
    fontFamily: "'Cinzel', serif",
    letterSpacing: 4,
    textTransform: "uppercase",
  },
  backBtn: {
    position: "absolute",
    top: 20,
    left: 20,
    zIndex: 10,
    background: "rgba(0,0,0,0.6)",
    border: "1px solid rgba(255,255,255,0.2)",
    borderRadius: 8,
    color: "#fff",
    fontSize: 16,
    fontFamily: "'Cinzel', serif",
    padding: "8px 16px",
    cursor: "pointer",
    transition: "background 0.2s",
  },
  cameraToggleBtn: {
    position: "absolute",
    top: 20,
    left: 110,
    zIndex: 10,
    background: "rgba(0,0,0,0.6)",
    border: "1px solid rgba(255,255,255,0.2)",
    borderRadius: 8,
    color: "#ff6b00",
    fontSize: 14,
    fontFamily: "'Cinzel', serif",
    padding: "8px 14px",
    cursor: "pointer",
    transition: "background 0.2s",
    letterSpacing: 1,
  },
  signDisplay: {
    position: "absolute",
    top: 20,
    right: 20,
    zIndex: 10,
    background: "rgba(0,0,0,0.7)",
    border: "1px solid rgba(255,107,0,0.4)",
    borderRadius: 10,
    padding: "10px 18px",
    display: "flex",
    alignItems: "baseline",
    gap: 10,
  },
  signDisplayText: {
    color: "#ff6b00",
    fontSize: 22,
    fontWeight: 700,
    fontFamily: "'Cinzel', serif",
    textTransform: "uppercase",
    letterSpacing: 2,
  },
  signDisplayConf: {
    color: "rgba(255,255,255,0.5)",
    fontSize: 14,
    fontFamily: "'Cinzel', serif",
  },
  jutsuNameOverlay: {
    position: "absolute",
    top: 20,
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: 10,
    color: "rgba(255,107,0,0.6)",
    fontSize: 18,
    fontWeight: 700,
    fontFamily: "'Cinzel', serif",
    letterSpacing: 3,
    textShadow: "0 0 20px rgba(255,107,0,0.3)",
    textAlign: "center",
    whiteSpace: "nowrap",
  },
  progressRingContainer: {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    zIndex: 10,
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
  },
  progressRingLabel: {
    position: "absolute",
    color: "#ff6b00",
    fontSize: 24,
    fontWeight: 700,
    fontFamily: "'Cinzel', serif",
  },
  stepRow: {
    position: "absolute",
    bottom: 40,
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: 10,
    display: "flex",
    gap: 12,
  },
  stepCell: {
    border: "2px solid rgba(255,255,255,0.2)",
    borderRadius: 10,
    padding: "12px 20px",
    minWidth: 90,
    textAlign: "center",
    fontFamily: "'Cinzel', serif",
    transition: "all 0.3s",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 6,
  },
  stepProgressBg: {
    width: "100%",
    height: 4,
    background: "rgba(255,255,255,0.1)",
    borderRadius: 2,
    overflow: "hidden",
  },
  stepProgressFill: {
    height: "100%",
    background: "#ff6b00",
    borderRadius: 2,
    transition: "width 0.1s",
  },

  // Record Mode
  recordModeBtn: {
    background: "none",
    border: "1px solid rgba(255,255,255,0.15)",
    borderRadius: 8,
    color: "rgba(255,255,255,0.35)",
    fontSize: 12,
    fontFamily: "'Cinzel', serif",
    padding: "6px 16px",
    cursor: "pointer",
    letterSpacing: 2,
    marginTop: 8,
    transition: "all 0.2s",
  },
  recTitle: {
    position: "absolute",
    top: 20,
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: 10,
    color: "#ff6b00",
    fontSize: 18,
    fontWeight: 700,
    fontFamily: "'Cinzel', serif",
    letterSpacing: 3,
  },
  recStatus: {
    position: "absolute",
    top: 20,
    right: 20,
    zIndex: 10,
    display: "flex",
    gap: 16,
    fontSize: 13,
    fontFamily: "'Courier New', monospace",
  },
  recPanel: {
    position: "absolute",
    bottom: 100,
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: 10,
    display: "flex",
    gap: 16,
  },
  recSignBtn: {
    border: "2px solid rgba(255,255,255,0.2)",
    borderRadius: 10,
    padding: "14px 24px",
    minWidth: 130,
    textAlign: "center",
    fontFamily: "'Cinzel', serif",
    cursor: "pointer",
    background: "rgba(0,0,0,0.6)",
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: 8,
    transition: "all 0.2s",
  },
  recProgressBg: {
    width: "100%",
    height: 4,
    background: "rgba(255,255,255,0.1)",
    borderRadius: 2,
    overflow: "hidden",
  },
  recProgressFill: {
    height: "100%",
    borderRadius: 2,
    transition: "width 0.15s",
  },
  recControls: {
    position: "absolute",
    bottom: 30,
    left: "50%",
    transform: "translateX(-50%)",
    zIndex: 10,
    display: "flex",
    alignItems: "center",
    gap: 10,
    minWidth: 400,
  },
  recCtrlBtn: {
    border: "none",
    borderRadius: 6,
    padding: "8px 16px",
    fontFamily: "'Courier New', monospace",
    fontSize: 13,
    fontWeight: 700,
    cursor: "pointer",
    letterSpacing: 1,
    textTransform: "uppercase",
  },

  // Debug
  debugPanel: {
    position: "absolute",
    bottom: 20,
    right: 20,
    zIndex: 10,
    background: "rgba(0,0,0,0.85)",
    border: "1px solid rgba(255,255,255,0.1)",
    borderRadius: 8,
    padding: "12px 16px",
    minWidth: 200,
    fontFamily: "'Courier New', monospace",
    fontSize: 12,
    display: "flex",
    flexDirection: "column",
    gap: 10,
  },
  debugTitle: {
    color: "rgba(255,255,255,0.3)",
    fontSize: 10,
    letterSpacing: 3,
    textTransform: "uppercase",
    borderBottom: "1px solid rgba(255,255,255,0.1)",
    paddingBottom: 6,
  },
  debugSection: {
    display: "flex",
    flexDirection: "column",
    gap: 3,
  },
  debugLabel: {
    color: "rgba(255,255,255,0.25)",
    fontSize: 10,
    letterSpacing: 1,
    textTransform: "uppercase",
    marginBottom: 2,
  },
  debugRow: {
    display: "flex",
    justifyContent: "space-between",
    gap: 12,
    fontSize: 12,
  },

  // Effect
  effectOverlay: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    zIndex: 20,
  },
  effectCanvas: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
  },
  chidoriFlash: {
    position: "absolute",
    top: 0,
    left: 0,
    width: "100%",
    height: "100%",
    background: "#fff",
    opacity: 0,
    pointerEvents: "none",
    transition: "opacity 0.1s",
    zIndex: 2,
  },
};
