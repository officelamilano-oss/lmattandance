"use client";

type FaceApi = typeof import("@vladmandic/face-api");
type FaceApiTfWithBackend = FaceApi["tf"] & {
  setBackend(backend: "cpu"): Promise<boolean>;
  ready(): Promise<void>;
};

export class FaceScanError extends Error {}

let faceApiPromise: Promise<FaceApi> | null = null;

function supportsBackendInitialization(
  tf: FaceApi["tf"],
): tf is FaceApiTfWithBackend {
  return (
    "setBackend" in tf &&
    typeof tf.setBackend === "function" &&
    "ready" in tf &&
    typeof tf.ready === "function"
  );
}

async function initializeFaceBackend(faceApi: FaceApi) {
  const tf = faceApi.tf;
  if (!supportsBackendInitialization(tf))
    throw new Error("TensorFlow.js backend initialization is unavailable.");

  const cpuReady = await tf.setBackend("cpu");
  if (!cpuReady)
    throw new Error(
      "Unable to initialize a TensorFlow.js backend for face recognition.",
    );
  await tf.ready();
}

async function loadFaceApi() {
  if (!faceApiPromise) {
    faceApiPromise = import("@vladmandic/face-api")
      .then(async (faceApi) => {
        await initializeFaceBackend(faceApi);
        await Promise.all([
          faceApi.nets.tinyFaceDetector.loadFromUri("/face-models"),
          faceApi.nets.faceLandmark68Net.loadFromUri("/face-models"),
          faceApi.nets.faceRecognitionNet.loadFromUri("/face-models"),
        ]);
        return faceApi;
      })
      .catch((error: unknown) => {
        faceApiPromise = null;
        throw error;
      });
  }
  return faceApiPromise;
}

function eyeAspectRatio(points: Array<{ x: number; y: number }>) {
  const distance = (first: number, second: number) =>
    Math.hypot(
      points[first].x - points[second].x,
      points[first].y - points[second].y,
    );
  return (
    (distance(1, 5) + distance(2, 4)) /
    (2 * Math.max(distance(0, 3), 0.001))
  );
}

function averageEyeAspectRatio(
  left: Array<{ x: number; y: number }>,
  right: Array<{ x: number; y: number }>,
) {
  return (eyeAspectRatio(left) + eyeAspectRatio(right)) / 2;
}

function wait(milliseconds: number) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

async function waitForVideoFrame(video: HTMLVideoElement) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0)
      return;
    await wait(100);
  }
  throw new Error(
    "The camera is open but not sending a video frame. Check the camera preview and try again.",
  );
}

export async function getFaceDescriptor(
  video: HTMLVideoElement,
  requireBlink: boolean,
) {
  await waitForVideoFrame(video);
  const faceApi = await loadFaceApi();
  const options = new faceApi.TinyFaceDetectorOptions({
    inputSize: 224,
    scoreThreshold: 0.6,
  });
  let sawOpenEyes = false;
  let sawBlink = false;
  const maxAttempts = requireBlink ? 36 : 12;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const detection = await faceApi
      .detectSingleFace(video, options)
      .withFaceLandmarks()
      .withFaceDescriptor();
    if (detection) {
      if (!requireBlink)
        return Array.from(detection.descriptor);
      const ratio = averageEyeAspectRatio(
        detection.landmarks.getLeftEye(),
        detection.landmarks.getRightEye(),
      );
      if (ratio > 0.22) sawOpenEyes = true;
      if (sawOpenEyes && ratio < 0.17) sawBlink = true;
      if (sawBlink && ratio > 0.22)
        return Array.from(detection.descriptor);
    }
    if (attempt < maxAttempts - 1) await wait(200);
  }
  throw new FaceScanError(
    requireBlink
      ? "Face not found or blink not detected. Look at the camera and blink once."
      : "Face not found. Center your face in the camera and try again.",
  );
}

export async function startFaceCamera(video: HTMLVideoElement) {
  if (!window.isSecureContext)
    throw new Error(
      "Camera access requires HTTPS or localhost. Open the app using a secure connection.",
    );
  if (!navigator.mediaDevices?.getUserMedia)
    throw new Error("This browser does not support camera access.");
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: "user",
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
    });
    video.srcObject = stream;
    await video.play();
    return stream;
  } catch (error) {
    for (const track of stream?.getTracks() ?? []) track.stop();
    if (video.srcObject === stream) video.srcObject = null;

    if (error instanceof DOMException) {
      if (
        error.name === "NotAllowedError" ||
        error.name === "PermissionDeniedError" ||
        error.name === "SecurityError"
      )
        throw new Error(
          "Camera permission is blocked. Allow camera access for this site in your browser settings, then try again.",
        );
      if (error.name === "NotFoundError" || error.name === "DevicesNotFoundError")
        throw new Error("No camera was found. Connect a camera and try again.");
      if (
        error.name === "NotReadableError" ||
        error.name === "TrackStartError" ||
        error.name === "AbortError"
      )
        throw new Error(
          "The camera is unavailable or already in use by another app. Close other camera apps and try again.",
        );
    }

    throw error;
  }
}

export function stopFaceCamera(stream: MediaStream | null) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}
