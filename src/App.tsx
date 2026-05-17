import React, { useState, useEffect, useRef } from 'react';
import { 
  Shield, 
  AlertTriangle, 
  MapPin, 
  Camera, 
  Bell, 
  User, 
  LogOut, 
  ChevronRight,
  Phone,
  Info,
  History,
  Settings,
  AlertCircle,
  Plus,
  X,
  Check,
  ZoomIn,
  ZoomOut,
  Maximize,
  Minimize,
  RefreshCw,
  Square,
  Play,
  Pause,
  WifiOff,
  Trash2,
  Clock,
  Zap,
  Activity,
  Music,
  Upload
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  GoogleGenAI, 
  Type as GeminiType 
} from "@google/genai";
import { 
  onAuthStateChanged, 
  signInWithPopup, 
  signOut, 
  User as FirebaseUser 
} from 'firebase/auth';
import { 
  collection, 
  addDoc, 
  onSnapshot, 
  query, 
  orderBy, 
  limit, 
  Timestamp,
  doc,
  setDoc,
  getDoc,
  getDocs,
  serverTimestamp,
  deleteDoc,
  writeBatch,
  where
} from 'firebase/firestore';
import { auth, db, googleProvider } from './firebase';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { formatDistanceToNow } from 'date-fns';

// Error Handling Types
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string;
    email?: string | null;
    emailVerified?: boolean;
    isAnonymous?: boolean;
  }
}

// Utility for tailwind classes
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Initialize Gemini AI
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// Types
interface ExternalCamera {
  id: string;
  name: string;
  url: string;
  type: 'MJPEG' | 'HLS'; // For now we focus on MJPEG as it's easiest for browsers
}

interface Alert {
  id: string;
  userId: string;
  type: 'AUTO_DETECTED' | 'SOS_MANUAL';
  status: 'ACTIVE' | 'RESOLVED';
  location: {
    latitude: number;
    longitude: number;
    address?: string;
    cameraName?: string;
  };
  timestamp: Timestamp;
  description?: string;
  evidenceImage?: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
}

export default function App() {
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [isMonitoring, setIsMonitoring] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [lastAnalysis, setLastAnalysis] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [activeToast, setActiveToast] = useState<{ message: string; type: 'success' | 'error' | 'warning' } | null>(null);
  const [isFlashing, setIsFlashing] = useState(false);
  const [analysisProgress, setAnalysisProgress] = useState(0);
  const [isRateLimited, setIsRateLimited] = useState(false);
  const [retryAfter, setRetryAfter] = useState(0);
  const [lastManualTime, setLastManualTime] = useState(0);
  const [isAutoMode, setIsAutoMode] = useState(true);
  const [requestsUsedToday, setRequestsUsedToday] = useState(0);
  const [requestsSuccessToday, setRequestsSuccessToday] = useState(0);
  const [requestsErrorToday, setRequestsErrorToday] = useState(0);
  const [isDailyQuotaExhausted, setIsDailyQuotaExhausted] = useState(false);
  const [isFirestoreQuotaExceeded, setIsFirestoreQuotaExceeded] = useState(false);
  const [isFirestoreUnavailable, setIsFirestoreUnavailable] = useState(false);
  const [externalCameras, setExternalCameras] = useState<ExternalCamera[]>([]);
  const [activeExternalUrl, setActiveExternalUrl] = useState<string | null>(null);
  const [newExternalName, setNewExternalName] = useState('');
  const [newExternalUrl, setNewExternalUrl] = useState('');
  const imgRef = useRef<HTMLImageElement>(null);
  const [hasShownQuotaWarning, setHasShownQuotaWarning] = useState(false);
  const [firestoreRetryCount, setFirestoreRetryCount] = useState(0);
  const [nextAnalysisIn, setNextAnalysisIn] = useState(0);
  const [managerEmails, setManagerEmails] = useState<string[]>([]);
  const [analysisInterval, setAnalysisInterval] = useState<number>(15);
  const [showSettings, setShowSettings] = useState(false);
  const [isAudioAlertEnabled, setIsAudioAlertEnabled] = useState(true);
  const [customAudioUrl, setCustomAudioUrl] = useState<string | null>(null);
  const [customAudioName, setCustomAudioName] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [cameraName, setCameraName] = useState<string>('Sân trường');
  const [isCameraNameConfirmed, setIsCameraNameConfirmed] = useState(true);
  const [isAbnormal, setIsAbnormal] = useState(false);
  const [expandedImage, setExpandedImage] = useState<string | null>(null);
  const [isClearingHistory, setIsClearingHistory] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [zoom, setZoom] = useState(1);
  const abnormalTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const cameraNameRef = useRef(cameraName);

  useEffect(() => {
    return () => {
      if (abnormalTimeoutRef.current) {
        clearTimeout(abnormalTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (isCameraNameConfirmed) {
      cameraNameRef.current = cameraName;
    }
  }, [cameraName, isCameraNameConfirmed]);

  // Load and persist request counter
  useEffect(() => {
    const today = new Date().toDateString();
    const storedDate = localStorage.getItem('safeguard_last_date');
    const storedCount = localStorage.getItem('safeguard_request_count');
    
    if (storedDate === today) {
      setRequestsUsedToday(parseInt(storedCount || '0', 10));
      setRequestsSuccessToday(parseInt(localStorage.getItem('safeguard_success_count') || '0', 10));
      setRequestsErrorToday(parseInt(localStorage.getItem('safeguard_error_count') || '0', 10));
      setIsDailyQuotaExhausted(localStorage.getItem('safeguard_quota_exhausted') === 'true');
    } else {
      localStorage.setItem('safeguard_last_date', today);
      localStorage.setItem('safeguard_request_count', '0');
      localStorage.setItem('safeguard_success_count', '0');
      localStorage.setItem('safeguard_error_count', '0');
      localStorage.setItem('safeguard_quota_exhausted', 'false');
      setRequestsUsedToday(0);
      setRequestsSuccessToday(0);
      setRequestsErrorToday(0);
      setIsDailyQuotaExhausted(false);
    }
  }, []);

  useEffect(() => {
    localStorage.setItem('safeguard_request_count', requestsUsedToday.toString());
    localStorage.setItem('safeguard_success_count', requestsSuccessToday.toString());
    localStorage.setItem('safeguard_error_count', requestsErrorToday.toString());
    localStorage.setItem('safeguard_quota_exhausted', isDailyQuotaExhausted.toString());
  }, [requestsUsedToday, requestsSuccessToday, requestsErrorToday, isDailyQuotaExhausted]);

  const incrementRequestCount = (isSuccess: boolean) => {
    setRequestsUsedToday(prev => prev + 1);
    if (isSuccess) setRequestsSuccessToday(prev => prev + 1);
    else setRequestsErrorToday(prev => prev + 1);
  };

  const playAlertSound = () => {
    if (!isAudioAlertEnabled) return;

    // Use custom audio if available
    if (customAudioUrl) {
      try {
        const audio = new Audio(customAudioUrl);
        audio.play().catch(e => console.error("Custom audio play error:", e));
        return;
      } catch (e) {
        console.error("Failed to play custom audio, falling back to siren:", e);
      }
    }

    try {
      const audioContext = new (window.AudioContext || (window as any).webkitAudioContext)();
      
      // Play a pulsed siren for 10 seconds
      const duration = 10;
      const pulseInterval = 0.8;
      
      for (let i = 0; i < duration / pulseInterval; i++) {
        const startTime = audioContext.currentTime + (i * pulseInterval);
        const oscillator = audioContext.createOscillator();
        const gainNode = audioContext.createGain();

        oscillator.type = 'sawtooth';
        // Siren effect: frequency sweeping
        oscillator.frequency.setValueAtTime(440, startTime);
        oscillator.frequency.exponentialRampToValueAtTime(880, startTime + pulseInterval * 0.5);
        oscillator.frequency.exponentialRampToValueAtTime(440, startTime + pulseInterval);
        
        gainNode.gain.setValueAtTime(0, startTime);
        gainNode.gain.linearRampToValueAtTime(0.1, startTime + 0.1);
        gainNode.gain.linearRampToValueAtTime(0, startTime + pulseInterval - 0.1);

        oscillator.connect(gainNode);
        gainNode.connect(audioContext.destination);

        oscillator.start(startTime);
        oscillator.stop(startTime + pulseInterval);
      }
    } catch (e) {
      console.error("Audio play error:", e);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('audio/')) {
      showToast("Vui lòng chọn tệp âm thanh hợp lệ", "error");
      return;
    }

    // Firestore limit is 1MB. Base64 increases size by ~33%. 
    // Limit raw file to 700KB to be safe.
    if (file.size > 700 * 1024) {
      showToast("Dung lượng tệp quá lớn (Tối đa 700KB). Vui lòng chọn tệp nhỏ hơn.", "error");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      const base64 = event.target?.result as string;
      setCustomAudioUrl(base64);
      setCustomAudioName(file.name);
      showToast(`Đã tải âm thanh: ${file.name}`, "success");
    };
    reader.readAsDataURL(file);
  };

  const [isLoggingIn, setIsLoggingIn] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const handleFirestoreError = (error: unknown, operationType: OperationType, path: string | null) => {
    const errInfo: FirestoreErrorInfo = {
      error: error instanceof Error ? error.message : String(error),
      authInfo: {
        userId: auth.currentUser?.uid,
        email: auth.currentUser?.email,
        emailVerified: auth.currentUser?.emailVerified,
        isAnonymous: auth.currentUser?.isAnonymous,
      },
      operationType,
      path
    };
    
    const isQuotaError = errInfo.error.toLowerCase().includes('quota') || errInfo.error.toLowerCase().includes('exceeded');
    const isUnavailableError = errInfo.error.toLowerCase().includes('unavailable') || errInfo.error.toLowerCase().includes('could not reach');
    
    if (isQuotaError) {
      setIsFirestoreQuotaExceeded(true);
      console.warn("Firestore Quota Exceeded. App will pause data sync.");
      if (!hasShownQuotaWarning) {
        showToast("Hạn mức dữ liệu Firestore đã hết. Dữ liệu sẽ không được cập nhật cho đến ngày mai.", "error");
        setHasShownQuotaWarning(true);
      }
      return;
    }

    if (isUnavailableError) {
      setIsFirestoreUnavailable(true);
      console.warn("Firestore Backend Unavailable. Operating in offline mode.");
      return;
    }

    console.error('Firestore Error: ', JSON.stringify(errInfo));
    if (errInfo.error.includes('permission-denied')) {
      showToast("Lỗi quyền truy cập dữ liệu. Vui lòng kiểm tra tài khoản.", "error");
    } else if (errInfo.error.includes('FAILED_PRECONDITION') && errInfo.error.includes('index')) {
      console.error("Firestore Index Required: ", errInfo.error);
      showToast("Hệ thống cần thiết lập chỉ mục dữ liệu. Vui lòng kiểm tra log console.", "warning");
    }
  };

  const retryFirestore = () => {
    setIsFirestoreQuotaExceeded(false);
    setIsFirestoreUnavailable(false);
    setFirestoreRetryCount(prev => prev + 1);
    showToast("Đang thử kết nối lại với dữ liệu...", "success");
  };

  // Toast helper
  const showToast = (message: string, type: 'success' | 'error' | 'warning' = 'success') => {
    setActiveToast({ message, type });
    setTimeout(() => setActiveToast(null), 5000);
  };

  // Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setLoading(false);
      if (u) {
        // Sync user profile
        setDoc(doc(db, 'users', u.uid), {
          displayName: u.displayName || 'Người dùng',
          email: u.email || '',
          photoURL: u.photoURL || '',
          lastSeen: serverTimestamp()
        }, { merge: true }).catch(err => handleFirestoreError(err, OperationType.WRITE, `users/${u.uid}`));
      }
    });
    return () => unsubscribe();
  }, []);

  // Settings fetch with Caching
  useEffect(() => {
    if (!user || isFirestoreQuotaExceeded || isFirestoreUnavailable) {
      if (!user) {
        setManagerEmails([]);
        localStorage.removeItem(`settings_${user?.uid}`);
      }
      return;
    }

    // Try to load from cache first
    const cachedSettings = localStorage.getItem(`settings_${user.uid}`);
    if (cachedSettings) {
      try {
        const data = JSON.parse(cachedSettings);
        if (data.managerEmails) setManagerEmails(data.managerEmails);
        if (data.analysisInterval) setAnalysisInterval(data.analysisInterval);
        if (data.isAudioAlertEnabled !== undefined) setIsAudioAlertEnabled(data.isAudioAlertEnabled);
        if (data.customAudioUrl) setCustomAudioUrl(data.customAudioUrl);
        if (data.customAudioName) setCustomAudioName(data.customAudioName);
      } catch (e) {
        console.error("Error parsing cached settings", e);
      }
    }

    if (user.uid.startsWith('mock-')) {
      console.log("Mock user active: skipping Firestore settings fetch.");
      return;
    }

    const fetchSettings = async () => {
      const path = `settings/${user.uid}`;
      try {
        const docSnap = await getDoc(doc(db, 'settings', user.uid));
        if (docSnap.exists()) {
          const data = docSnap.data();
          if (data.managerEmails) setManagerEmails(data.managerEmails);
          else if (data.managerEmail) setManagerEmails([data.managerEmail]);
          if (data.analysisInterval) setAnalysisInterval(data.analysisInterval);
          if (data.isAudioAlertEnabled !== undefined) setIsAudioAlertEnabled(data.isAudioAlertEnabled);
          if (data.customAudioUrl) setCustomAudioUrl(data.customAudioUrl);
          if (data.customAudioName) setCustomAudioName(data.customAudioName);
          if (data.externalCameras) setExternalCameras(data.externalCameras);
          
          // Update cache
          localStorage.setItem(`settings_${user.uid}`, JSON.stringify(data));
        }
        setIsFirestoreQuotaExceeded(false);
      } catch (err: any) {
        const isQuota = err.message?.toLowerCase().includes('quota') || err.message?.toLowerCase().includes('exceeded') || err.code === 'resource-exhausted';
        if (isQuota) {
          setIsFirestoreQuotaExceeded(true);
          if (localStorage.getItem(`settings_${user.uid}`)) {
            console.warn("Settings fetch failed (Quota), using cache.");
            return; // Silent return if we have cache
          }
        }
        handleFirestoreError(err, OperationType.GET, path);
      }
    };

    fetchSettings();
  }, [user, firestoreRetryCount, isFirestoreQuotaExceeded]);

  // Location tracking
  useEffect(() => {
    if ("geolocation" in navigator) {
      const watchId = navigator.geolocation.watchPosition(
        (pos) => {
          setLocation({
            lat: pos.coords.latitude,
            lng: pos.coords.longitude
          });
        },
        (err) => {
          console.error("Location error:", err);
        },
        { enableHighAccuracy: true }
      );
      return () => navigator.geolocation.clearWatch(watchId);
    }
  }, []);

  // Real-time alerts listener - Optimized to limit(1) to save quota
  useEffect(() => {
    if (!user || isFirestoreQuotaExceeded || isFirestoreUnavailable) return;
    
    if (user.uid.startsWith('mock-')) {
      console.log("Mock user active: skipping Firestore real-time listener.");
      return;
    }
    
    const qLatest = query(collection(db, 'alerts'), orderBy('timestamp', 'desc'), limit(1));
    const unsubscribeLatest = onSnapshot(
      qLatest, 
      (snapshot) => {
        if (!snapshot.empty && !snapshot.metadata.hasPendingWrites) {
          const latestAlert = { id: snapshot.docs[0].id, ...snapshot.docs[0].data() } as Alert;
          const now = new Date().getTime();
          const alertTime = latestAlert.timestamp?.toDate().getTime() || 0;
          
          if (now - alertTime < 30000) {
            const severityMap: Record<string, string> = {
              'LOW': 'Thấp', 'MEDIUM': 'Bình thường', 'HIGH': 'Cao', 'CRITICAL': 'Nguy hiểm'
            };
            const severityLabel = severityMap[latestAlert.severity] || latestAlert.severity;
            
            showToast(
              `[${severityLabel}] CẢNH BÁO MỚI: ${latestAlert.type === 'SOS_MANUAL' ? 'SOS Khẩn cấp' : latestAlert.description}`,
              latestAlert.severity === 'CRITICAL' ? 'error' : 'warning'
            );
            
            // Update the alerts list with the new one if it's not already there
            setAlerts(prev => {
              if (prev.some(a => a.id === latestAlert.id)) return prev;
              return [latestAlert, ...prev].slice(0, 20);
            });
          }
        }
        setIsFirestoreQuotaExceeded(false);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'alerts (limit 1)')
    );

    return () => unsubscribeLatest();
  }, [user, firestoreRetryCount, isFirestoreQuotaExceeded]);

  // Fetch history only when needed
  useEffect(() => {
    if (!user || !showHistory || isFirestoreUnavailable) return;

    if (user.uid.startsWith('mock-')) {
      console.log("Mock user active: generating simulated alert history.");
      setAlerts([
        {
          id: 'mock-alert-1',
          userId: user.uid,
          type: 'AUTO_DETECTED',
          status: 'RESOLVED',
          location: { latitude: 10.762622, longitude: 106.660172, address: 'Sân bóng trường học', cameraName: 'Sân bóng' },
          timestamp: Timestamp.now(),
          description: 'Phát hiện hành vi xô đẩy, gây gổ bạo lực học đường nhóm 3 học sinh',
          severity: 'HIGH'
        },
        {
          id: 'mock-alert-2',
          userId: user.uid,
          type: 'AUTO_DETECTED',
          status: 'RESOLVED',
          location: { latitude: 10.762622, longitude: 106.660172, address: 'Hành lang tầng 3', cameraName: 'Hành lang' },
          timestamp: Timestamp.fromMillis(Date.now() - 3600000),
          description: 'Phát hiện vật thể nghi vấn: vật nhọn bằng kim loại (nghi dao găm)',
          severity: 'CRITICAL'
        }
      ] as any);
      return;
    }

    const fetchHistory = async () => {
      // If quota already exceeded, don't try unless it's a retry
      if (isFirestoreQuotaExceeded && firestoreRetryCount === 0) return;

      console.log("Fetching alert history for user:", user.email);
      const q = query(
        collection(db, 'alerts'), 
        where('userId', '==', user.uid),
        orderBy('timestamp', 'desc'), 
        limit(50)
      );
      
      try {
        const snapshot = await getDocs(q);
        const newAlerts = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() })) as Alert[];
        console.log(`Fetched ${newAlerts.length} alerts`);
        setAlerts(newAlerts);
        setIsFirestoreQuotaExceeded(false);
      } catch (err) {
        console.error("Error fetching history:", err);
        handleFirestoreError(err, OperationType.LIST, 'alerts history');
      }
    };

    fetchHistory();
  }, [user, showHistory, firestoreRetryCount]);

  // Camera handling
  const getDevices = async () => {
    try {
      const allDevices = await navigator.mediaDevices.enumerateDevices();
      const videoDevices = allDevices.filter(device => device.kind === 'videoinput');
      setDevices(videoDevices);
      if (videoDevices.length > 0 && !selectedDeviceId) {
        setSelectedDeviceId(videoDevices[0].deviceId);
      }
    } catch (err) {
      console.error("Error enumerating devices:", err);
    }
  };

  useEffect(() => {
    getDevices();
    // Listen for device changes
    navigator.mediaDevices.addEventListener('devicechange', getDevices);
    return () => navigator.mediaDevices.removeEventListener('devicechange', getDevices);
  }, []);

  const startCamera = async (deviceId?: string) => {
    try {
      // Stop existing stream if any
      if (streamRef.current) {
        streamRef.current.getTracks().forEach(track => track.stop());
        streamRef.current = null;
      }
      setActiveExternalUrl(null);

      // Check if it's an external camera ID
      const external = externalCameras.find(c => c.id === deviceId);
      if (external) {
        setActiveExternalUrl(external.url);
        setIsMonitoring(true);
        showToast(`Đã kết nối: ${external.name}`, "success");
        return;
      }

      const constraints: MediaStreamConstraints = {
        video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: { ideal: 'environment' } },
        audio: false
      };

      const stream = await navigator.mediaDevices.getUserMedia(constraints);
      
      streamRef.current = stream;
      setIsMonitoring(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }
      showToast("Đã bật giám sát AI", "success");
      
      // Refresh device list to get labels if they were missing
      getDevices();
    } catch (err) {
      console.error("Camera error:", err);
      showToast("Không thể truy cập camera. Vui lòng cấp quyền.", "error");
    }
  };

  // Attach stream when video element is ready
  useEffect(() => {
    if (isMonitoring && videoRef.current && streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [isMonitoring, showHistory]);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    setActiveExternalUrl(null);
    setIsMonitoring(false);
    showToast("Đã tắt giám sát", "warning");
  };

  // Helper to safely parse JSON from AI response
  const safeJsonParse = (text: string) => {
    try {
      // Direct parse attempt
      return JSON.parse(text);
    } catch (e) {
      // Attempt to extract JSON from markdown or extra text
      try {
        const firstBrace = text.indexOf('{');
        const lastBrace = text.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
          const jsonStr = text.substring(firstBrace, lastBrace + 1);
          return JSON.parse(jsonStr);
        }
      } catch (innerE) {
        console.error("Failed to clean and parse JSON:", text);
      }
      throw e;
    }
  };

  // AI Analysis Logic
  const analyzeFrame = async (isManual = false) => {
    // Only block auto-analysis if rate limited. Manual can always try.
    if ((!videoRef.current && !imgRef.current) || !canvasRef.current || !isMonitoring || isAnalyzing || (!isManual && isRateLimited)) return;
    
    const source = activeExternalUrl ? imgRef.current : videoRef.current;
    if (!source) return;

    const width = activeExternalUrl ? (source as HTMLImageElement).naturalWidth : (source as HTMLVideoElement).videoWidth;
    const height = activeExternalUrl ? (source as HTMLImageElement).naturalHeight : (source as HTMLVideoElement).videoHeight;

    if (width === 0 || height === 0) return;

    setIsAnalyzing(true);
    try {
      const canvas = canvasRef.current;
      
      // Native Quality: Use 1.0 scale for full camera resolution
      const scale = 1.0;
      canvas.width = width * scale;
      canvas.height = height * scale;
      
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(source, 0, 0, canvas.width, canvas.height);

      // Draw timestamp on image for evidence
      const timestampStr = new Date().toLocaleString('vi-VN');
      ctx.font = 'bold 20px monospace';
      ctx.fillStyle = '#00ff00'; // Bright green for visibility
      ctx.strokeStyle = 'black';
      ctx.lineWidth = 4;
      ctx.strokeText(timestampStr, 30, canvas.height - 30);
      ctx.fillText(timestampStr, 30, canvas.height - 30);

      // For analysis, we use the full image
      const base64ImageForAnalysis = canvas.toDataURL('image/jpeg', 0.8);
      
      // Increment request counter
      incrementRequestCount(true);
      
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: [
          {
            parts: [
              { text: "Phân tích hình ảnh tìm bạo lực học đường (đánh nhau, xô đẩy, bắt nạt) HOẶC vật dụng nguy hiểm (dao, kiếm, vũ khí). Trả về kết quả chính xác theo định dạng JSON." },
              {
                inlineData: {
                  mimeType: "image/jpeg",
                  data: base64ImageForAnalysis.split(",")[1],
                },
              },
            ],
          },
        ],
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: GeminiType.OBJECT,
            properties: {
              detected: { type: GeminiType.BOOLEAN },
              severity: { 
                type: GeminiType.STRING,
                enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']
              },
              description: { type: GeminiType.STRING },
              box_2d: { 
                type: GeminiType.ARRAY,
                items: { type: GeminiType.NUMBER },
                description: "[ymin, xmin, ymax, xmax] coordinates from 0-1000"
              }
            },
            required: ['detected', 'severity', 'description']
          }
        },
      });

      const result = safeJsonParse(response.text || "{}");

      if (result.detected || isManual) {
        // Draw red box if detected
        if (result.detected && result.box_2d && result.box_2d.length === 4) {
          const [ymin, xmin, ymax, xmax] = result.box_2d;
          // Coordinates are 0-1000
          const left = (xmin / 1000) * canvas.width;
          const top = (ymin / 1000) * canvas.height;
          const width = ((xmax - xmin) / 1000) * canvas.width;
          const height = ((ymax - ymin) / 1000) * canvas.height;

          ctx.strokeStyle = '#ff0000';
          ctx.lineWidth = 4;
          ctx.strokeRect(left, top, width, height);
          
          // Add a small label
          ctx.fillStyle = '#ff0000';
          ctx.fillRect(left, top - 20, 80, 20);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 12px sans-serif';
          ctx.fillText('CẢNH BÁO', left + 5, top - 5);
        }

        // Re-capture with the box drawn
        const finalImage = canvas.toDataURL('image/jpeg', 0.7).split(',')[1];
        const desc = result.detected ? result.description : (isManual ? "Chụp ảnh bằng chứng thủ công" : "Phát hiện nghi vấn");
        const sev = result.detected ? result.severity : 'MEDIUM';
        
        setLastAnalysis(`Phát hiện: ${desc}`);
        
        // Clear any existing timeout
        if (abnormalTimeoutRef.current) {
          clearTimeout(abnormalTimeoutRef.current);
        }
        
        setIsAbnormal(true);
        playAlertSound();
        // Set timeout to clear the warning after 10 seconds
        abnormalTimeoutRef.current = setTimeout(() => {
          setIsAbnormal(false);
          setLastAnalysis("Môi trường trường học an toàn");
          abnormalTimeoutRef.current = null;
        }, 10000);

        setIsFlashing(true);
        setTimeout(() => setIsFlashing(false), 150);
        
        // AUTO SAVE: Trigger alert with image
        await triggerAlert(isManual ? 'SOS_MANUAL' : 'AUTO_DETECTED', desc, sev, finalImage);
        showToast(isManual ? "Đã lưu bằng chứng thủ công" : "Đã tự động lưu bằng chứng hình ảnh", "success");
      } else {
        // Only set to safe if there's no active abnormal timeout
        if (!abnormalTimeoutRef.current) {
          setLastAnalysis("Môi trường trường học an toàn");
          setIsAbnormal(false);
        }
      }
      
      setIsRateLimited(false);
      setRetryAfter(0);
    } catch (err: any) {
      const errorString = typeof err === 'string' ? err : (err.message || JSON.stringify(err));
      
      const isQuotaError = errorString.includes('429') || 
                          errorString.includes('RESOURCE_EXHAUSTED') || 
                          errorString.includes('quota') ||
                          errorString.includes('limit') ||
                          err.status === 429 ||
                          (err.error && err.error.code === 429) ||
                          (err.response && err.response.status === 429);

      if (isQuotaError) {
        incrementRequestCount(false);
        // Robust check for daily quota vs rate limit
        // "billing" or "plan" or "budget" in message usually indicates monthly/daily limit rather than 15RPM rate limit
        const isDaily = errorString.toLowerCase().includes('quota') && (
                          errorString.toLowerCase().includes('billing') || 
                          errorString.toLowerCase().includes('plan') || 
                          errorString.toLowerCase().includes('details') ||
                          errorString.toLowerCase().includes('daily')
                        ) || 
                        errorString.includes('RESOURCE_EXHAUSTED') ||
                        (requestsUsedToday > 1450);
        
        if (isDaily) {
          setIsDailyQuotaExhausted(true);
          setIsMonitoring(false);
          setLastAnalysis("HẠN MỨC API ĐÃ HẾT");
          if (!isDailyQuotaExhausted) {
            showToast("Hạn mức API ngày hôm nay đã hết. Vui lòng quay lại sau hoặc kiểm tra gói cước.", "error");
          }
        } else {
          setIsRateLimited(true);
          setRetryAfter(60); 
          if (!isRateLimited) {
            showToast("Tốc độ yêu cầu quá nhanh. Hệ thống sẽ tạm nghỉ 1 phút.", "warning");
          }
        }
      } else {
        console.error("Non-quota AI error details:", err);
        showToast("Lỗi phân tích AI. Vui lòng kiểm tra kết nối mạng.", "warning");
      }
    } finally {
      setIsAnalyzing(false);
    }
  };

  // Rate limit countdown
  useEffect(() => {
    if (isRateLimited && retryAfter > 0) {
      const timer = setInterval(() => {
        setRetryAfter(prev => {
          if (prev <= 1) {
            setIsRateLimited(false);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(timer);
    }
  }, [isRateLimited, retryAfter]);

  // Auto-analysis loop
  useEffect(() => {
    let interval: NodeJS.Timeout;
    let progressInterval: NodeJS.Timeout;
    // Dynamic analysis cycle to prevent quota exhaustion
    // Base: 15s. Slows down as daily limit (1500) approaches.
    const getCycleTime = () => {
      if (requestsUsedToday > 1400) return Math.max(120000, analysisInterval * 1000); // 2 mins min
      if (requestsUsedToday > 1200) return Math.max(60000, analysisInterval * 1000);  // 1 min min
      return analysisInterval * 1000;
    };
    
    const CYCLE_TIME = getCycleTime();
    
    if (isMonitoring && !isRateLimited && !isDailyQuotaExhausted && isAutoMode) {
      setAnalysisProgress(0);
      setNextAnalysisIn(CYCLE_TIME / 1000);
      
      // The analysis trigger
      interval = setInterval(() => {
        if (document.visibilityState === 'visible') {
          analyzeFrame();
        }
        setAnalysisProgress(0);
        setNextAnalysisIn(CYCLE_TIME / 1000);
      }, CYCLE_TIME);

      // The progress bar and countdown update (every 100ms for smoothness)
      progressInterval = setInterval(() => {
        setAnalysisProgress(prev => {
          if (prev >= 100) return 0;
          return prev + (100 / (CYCLE_TIME / 100));
        });
        setNextAnalysisIn(prev => {
          const newVal = prev - 0.1;
          return newVal <= 0 ? (CYCLE_TIME / 1000) : newVal;
        });
      }, 100);
    }
    
    return () => {
      clearInterval(interval);
      clearInterval(progressInterval);
    };
  }, [isMonitoring, isRateLimited]);

  const triggerAlert = async (
    type: 'AUTO_DETECTED' | 'SOS_MANUAL', 
    desc: string, 
    severity: Alert['severity'] = 'HIGH',
    image?: string
  ) => {
    if (!user) return;

    const path = 'alerts';
    const alertData = {
      userId: user.uid,
      type,
      status: 'ACTIVE',
      location: {
        address: cameraNameRef.current || "Camera chung",
        cameraName: cameraNameRef.current || "Camera chung"
      },
      timestamp: serverTimestamp(),
      description: desc,
      severity,
      evidenceImage: image ? `data:image/jpeg;base64,${image}` : null
    };

    // Send email ONLY if recipients are configured
    const validEmails = managerEmails.filter(e => e.trim() !== '' && e.includes('@'));
    if (validEmails.length > 0) {
      fetch('/api/send-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: validEmails.join(', '),
          alert: {
            ...alertData,
            timestamp: new Date().toISOString(),
            evidenceImage: image ? `data:image/jpeg;base64,${image}` : null
          }
        })
      }).then(async res => {
        if (!res.ok) {
          const data = await res.json();
          console.error("Email alert API error:", data.error);
          // Silent log for server config issues
          if (res.status === 401 || res.status === 500) {
            console.warn("Email configuration issue on server");
          }
        }
      }).catch(e => {
        console.error("Failed to send email alert:", e);
      });
    }

    if (user.uid.startsWith('mock-')) {
      console.log("Mock user active: saving alert locally only.");
      const newAlert: Alert = {
        id: `mock-alert-${Date.now()}`,
        ...alertData,
        timestamp: Timestamp.now()
      } as any;
      setAlerts(prev => {
        const exists = prev.find(a => a.id === newAlert.id);
        if (exists) return prev;
        return [newAlert, ...prev].slice(0, 50);
      });
      showToast(`[DEMO] Đã lưu cảnh báo: ${desc}`, severity === 'CRITICAL' ? 'error' : 'success');
      if ('vibrate' in navigator) navigator.vibrate([500, 200, 500]);
      return;
    }

    try {
      // Ensure we have a valid timestamp even if serverTimestamp() is delayed
      const docRef = await addDoc(collection(db, path), alertData);
      console.log("Alert saved successfully:", docRef.id);
      
      // Update local state immediately for better UX
      const newAlert: Alert = {
        id: docRef.id,
        ...alertData,
        timestamp: Timestamp.now() 
      } as Alert;
      
      setAlerts(prev => {
        const exists = prev.find(a => a.id === docRef.id);
        if (exists) return prev;
        return [newAlert, ...prev].slice(0, 50);
      });
      
      showToast(`Đã lưu cảnh báo: ${desc}`, severity === 'CRITICAL' ? 'error' : 'success');
      if ('vibrate' in navigator) navigator.vibrate([500, 200, 500]);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
      // Still show a toast even if Firestore fails, as email might have been sent
      showToast("Cảnh báo đã được ghi nhận (Lỗi lưu trữ)", "warning");
    }
  };

  const testCapture = () => {
    if (isRateLimited) {
      showToast(`Hệ thống đang hồi phục, vui lòng đợi ${Math.floor(retryAfter / 60)}:${(retryAfter % 60).toString().padStart(2, '0')}`, "warning");
      return;
    }
    
    const now = Date.now();
    // 5s cooldown between manual captures for all users
    const cooldown = 5000;
    if (now - lastManualTime < cooldown) { 
      showToast(`Vui lòng đợi ${cooldown/1000} giây giữa các lần phân tích`, "warning");
      return;
    }
    
    setLastManualTime(now);
    analyzeFrame(true);
  };

  const handleLogin = async () => {
    if (isLoggingIn) return;
    setIsLoggingIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error: any) {
      console.error("Login error:", error);
      if (error.code === 'auth/cancelled-popup-request' || error.code === 'auth/popup-closed-by-user') {
        showToast("Đăng nhập bị hủy", "warning");
      } else if (error.code === 'auth/unauthorized-domain' || (error.message && error.message.includes('unauthorized-domain'))) {
        console.warn("Tên miền localhost chưa được ủy quyền trên Firebase của AI Studio. Tự động chuyển sang tài khoản Demo.");
        
        // Mock a logged-in supervisor user so they can fully test the application locally
        setUser({
          uid: 'mock-supervisor-123',
          displayName: 'Giám sát viên (Demo)',
          email: 'demo-giam-sat@lachanai.com',
          photoURL: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?w=150',
          emailVerified: true
        } as any);
        
        showToast("Đăng nhập Demo thành công! (Dành cho Local Dev)", "success");
      } else {
        showToast("Lỗi đăng nhập", "error");
      }
    } finally {
      setIsLoggingIn(false);
    }
  };

  const [isSendingTest, setIsSendingTest] = useState(false);

  const handleLogout = () => {
    signOut(auth);
    setShowHistory(false);
    setAlerts([]);
  };

  const deleteAlert = async (alertId: string) => {
    if (!user) return;
    
    if (user.uid.startsWith('mock-')) {
      setAlerts(prev => prev.filter(a => a.id !== alertId));
      showToast("Đã xóa cảnh báo (Chế độ Demo)", "success");
      return;
    }

    try {
      await deleteDoc(doc(db, 'alerts', alertId));
      setAlerts(prev => prev.filter(a => a.id !== alertId));
      showToast("Đã xóa cảnh báo", "success");
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `alerts/${alertId}`);
    }
  };

  const clearAllHistory = async () => {
    if (!user || alerts.length === 0 || isClearingHistory) return;
    
    if (user.uid.startsWith('mock-')) {
      setAlerts([]);
      showToast("Đã xóa toàn bộ lịch sử (Chế độ Demo)", "success");
      setShowClearConfirm(false);
      return;
    }

    setIsClearingHistory(true);
    try {
      // Query all alerts for the current user
      const q = query(collection(db, 'alerts'), where('userId', '==', user.uid));
      const snapshot = await getDocs(q);
      
      if (snapshot.empty) {
        setAlerts([]);
        setIsClearingHistory(false);
        setShowClearConfirm(false);
        return;
      }

      // Firestore batches support up to 500 operations
      const MAX_BATCH_SIZE = 500;
      const chunks = [];
      for (let i = 0; i < snapshot.docs.length; i += MAX_BATCH_SIZE) {
        chunks.push(snapshot.docs.slice(i, i + MAX_BATCH_SIZE));
      }

      for (const chunk of chunks) {
        const batch = writeBatch(db);
        chunk.forEach((doc) => {
          batch.delete(doc.ref);
        });
        await batch.commit();
      }

      setAlerts([]);
      showToast("Đã xóa toàn bộ lịch sử", "success");
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'alerts history (all)');
      console.error("Error clearing history:", err);
    } finally {
      setIsClearingHistory(false);
      setShowClearConfirm(false);
    }
  };

  const [emailStatus, setEmailStatus] = useState<{configured: boolean, user: string, passLength: number, isAppPassFormat: boolean} | null>(null);

  const fetchEmailStatus = async () => {
    try {
      const res = await fetch('/api/email-config-status');
      const data = await res.json();
      setEmailStatus(data);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    if (showSettings) {
      fetchEmailStatus();
    }
  }, [showSettings]);

  const sendTestEmail = async () => {
    if (managerEmails.length === 0) {
      showToast("Vui lòng thêm ít nhất một email", "warning");
      return;
    }
    setIsSendingTest(true);
    try {
      const response = await fetch('/api/send-alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: managerEmails.join(', '),
          alert: {
            type: 'TEST',
            severity: 'LOW',
            description: 'Đây là email thử nghiệm từ hệ thống Lá Chắn AI.',
            location: { latitude: 0, longitude: 0 },
            timestamp: new Date()
          }
        })
      });
      if (response.ok) {
        showToast("Đã gửi email thử nghiệm thành công", "success");
      } else {
        const errorData = await response.json();
        throw new Error(errorData.error || "Failed to send");
      }
    } catch (e) {
      console.error("Test email error:", e);
      showToast(e instanceof Error ? e.message : "Lỗi khi gửi email thử nghiệm", "error");
    } finally {
      setIsSendingTest(false);
    }
  };

  const saveSettings = async () => {
    if (!user) return;
    
    if (user.uid.startsWith('mock-')) {
      console.log("Mock user active: saving settings to localStorage only.");
      const settingsData = {
        managerEmails,
        analysisInterval,
        isAudioAlertEnabled,
        customAudioUrl,
        customAudioName,
        externalCameras,
        updatedAt: new Date().toISOString()
      };
      localStorage.setItem(`settings_${user.uid}`, JSON.stringify(settingsData));
      showToast("Đã lưu cài đặt cục bộ thành công! (Chế độ Demo)", "success");
      setShowSettings(false);
      return;
    }
    
    try {
      const settingsData = {
        managerEmails,
        analysisInterval,
        isAudioAlertEnabled,
        customAudioUrl,
        customAudioName,
        externalCameras,
        updatedAt: serverTimestamp()
      };
      await setDoc(doc(db, 'settings', user.uid), settingsData, { merge: true });
      
      // Update cache immediately
      localStorage.setItem(`settings_${user.uid}`, JSON.stringify(settingsData));
      
      showToast("Đã lưu cài đặt thành công", "success");
      setShowSettings(false);
    } catch (e) {
      console.error("Save settings error:", e);
      showToast("Lỗi khi lưu cài đặt", "error");
    }
  };

  const addExternalCamera = () => {
    if (!newExternalName || !newExternalUrl) {
      showToast("Vui lòng nhập đủ tên và URL", "warning");
      return;
    }
    const newCam: ExternalCamera = {
      id: `ext_${Date.now()}`,
      name: newExternalName,
      url: newExternalUrl,
      type: 'MJPEG'
    };
    setExternalCameras([...externalCameras, newCam]);
    setNewExternalName('');
    setNewExternalUrl('');
    showToast("Đã thêm camera IP", "success");
  };

  const removeExternalCamera = (id: string) => {
    setExternalCameras(externalCameras.filter(c => c.id !== id));
    if (selectedDeviceId === id) setSelectedDeviceId('');
  };

  // Group alerts by day
  const groupedAlerts = alerts.reduce((groups: { [key: string]: Alert[] }, alert) => {
    if (!alert.timestamp) return groups;
    try {
      const d = alert.timestamp.toDate();
      // Use YYYY-MM-DD as key for reliable sorting
      const dateKey = `${d.getFullYear()}-${(d.getMonth() + 1).toString().padStart(2, '0')}-${d.getDate().toString().padStart(2, '0')}`;
      if (!groups[dateKey]) groups[dateKey] = [];
      groups[dateKey].push(alert);
    } catch (e) {
      console.error("Error grouping alert:", e, alert);
    }
    return groups;
  }, {});

  if (loading) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center">
        <motion.div 
          animate={{ scale: [1, 1.1, 1] }}
          transition={{ repeat: Infinity, duration: 2 }}
          className="text-emerald-500"
        >
          <Shield size={48} />
        </motion.div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-zinc-900 font-sans overflow-x-hidden">
      {/* Toast Notification */}
      <AnimatePresence>
        {activeToast && (
          <motion.div
            initial={{ y: -100, opacity: 0 }}
            animate={{ y: 20, opacity: 1 }}
            exit={{ y: -100, opacity: 0 }}
            className="fixed top-0 left-1/2 -translate-x-1/2 z-[100] w-[90%] max-w-md"
          >
            <div className={cn(
              "p-4 rounded-2xl shadow-2xl border flex items-center gap-3",
              activeToast.type === 'error' ? "bg-red-600 border-red-500 text-white" :
              activeToast.type === 'warning' ? "bg-orange-600 border-orange-500 text-white" :
              "bg-zinc-900 border-zinc-800 text-emerald-500"
            )}>
              <AlertCircle size={20} />
              <span className="text-sm font-bold">{activeToast.message}</span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Header */}
      <header className="sticky top-0 z-50 bg-white/80 backdrop-blur-md border-b border-zinc-100 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Shield className="text-emerald-500" size={32} />
          <div className="flex flex-col">
            <span className="font-bold text-lg tracking-tight leading-none">Lá Chắn AI</span>
            <span className="text-[10px] text-zinc-400 font-medium bg-zinc-100 px-2 py-0.5 rounded-full mt-1">Bạo lực & Vật nguy hiểm</span>
          </div>
        </div>
        <div className="flex items-center gap-2 md:gap-4">
          {isFirestoreQuotaExceeded && (
            <div className="hidden lg:flex items-center gap-2 px-3 py-1 bg-rose-50 text-rose-600 rounded-full border border-rose-100 animate-pulse">
              <AlertTriangle size={14} />
              <span className="text-[10px] font-bold uppercase tracking-tight">Hết hạn mức dữ liệu</span>
            </div>
          )}

          {isFirestoreUnavailable && (
            <div className="hidden lg:flex items-center gap-2 px-3 py-1 bg-amber-50 text-amber-600 rounded-full border border-amber-100">
              <WifiOff size={14} />
              <span className="text-[10px] font-bold uppercase tracking-tight">Mất kết nối dữ liệu (Offline)</span>
            </div>
          )}
          
          <div className="flex items-center gap-2 bg-zinc-50 p-1 rounded-full border border-zinc-100">
            {user ? (
              <>
                <div className="flex items-center gap-2 pl-3 pr-1 py-1">
                  <div className="flex flex-col items-end hidden md:flex">
                    <span className="text-xs font-bold text-zinc-900 truncate max-w-[120px]">{user.displayName}</span>
                    <span className="text-[9px] font-bold uppercase tracking-tighter text-zinc-400">
                      Tài khoản Google
                    </span>
                  </div>
                  <div className="relative">
                    {user.photoURL ? (
                      <img src={user.photoURL} alt={user.displayName || ''} className="w-8 h-8 rounded-full border border-zinc-200" referrerPolicy="no-referrer" />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-emerald-500 flex items-center justify-center text-white font-bold text-sm">
                        {user.displayName?.charAt(0) || 'U'}
                      </div>
                    )}
                  </div>
                </div>
                <div className="h-4 w-[1px] bg-zinc-200 mx-1" />
                <button 
                  onClick={handleLogout}
                  className="p-2 hover:bg-zinc-200 rounded-full transition-colors text-zinc-500"
                  title="Đăng xuất"
                >
                  <LogOut size={20} />
                </button>
              </>
            ) : (
              <button 
                onClick={handleLogin}
                className="flex items-center gap-2 px-4 py-1.5 bg-zinc-900 text-white rounded-full text-xs font-bold hover:bg-zinc-800 transition-all"
              >
                <User size={14} />
                Đăng nhập Google
              </button>
            )}
          </div>

          {user && (
            <div className="flex items-center gap-2">
              <button 
                onClick={() => setShowHistory(!showHistory)}
                className={cn(
                  "p-2.5 rounded-full transition-all relative",
                  showHistory ? "bg-emerald-500 text-white shadow-lg shadow-emerald-500/20" : "hover:bg-zinc-100 text-zinc-500"
                )}
                title="Lịch sử cảnh báo"
              >
                <History size={24} />
                {alerts.filter(a => a.status === 'ACTIVE').length > 0 && (
                  <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 bg-red-500 rounded-full border-2 border-white animate-pulse" />
                )}
              </button>
              <button 
                onClick={() => setShowSettings(true)}
                className="p-2.5 hover:bg-zinc-100 rounded-full transition-colors text-zinc-500"
                title="Cài đặt"
              >
                <Settings size={24} />
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-2xl mx-auto p-4 space-y-6 pb-32">
        {!user ? (
          /* Landing Page / Login Prompt */
          <div className="py-12 flex flex-col items-center justify-center text-center space-y-8">
            <motion.div 
              initial={{ y: -20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              className="flex justify-center"
            >
              <div className="p-6 bg-emerald-500/10 rounded-full border border-emerald-500/20">
                <Shield size={80} className="text-emerald-500" />
              </div>
            </motion.div>
            
            <div className="space-y-4">
              <h1 className="text-3xl md:text-5xl font-bold tracking-tight">Cảnh báo bạo lực & Vật nguy hiểm</h1>
              <p className="text-zinc-500 text-lg font-medium max-w-md mx-auto">
                Hệ thống giám sát an ninh thông minh sử dụng AI để bảo vệ môi trường học đường.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-4 w-full max-w-md py-4">
              <div className="flex items-start gap-4 p-4 bg-zinc-50 rounded-2xl border border-zinc-100 text-left">
                <Camera size={24} className="text-emerald-500 shrink-0 mt-1" />
                <div>
                  <h3 className="font-bold">Giám sát thời gian thực</h3>
                  <p className="text-sm text-zinc-500">Phân tích video trực tiếp để phát hiện hành vi bất thường.</p>
                </div>
              </div>
              <div className="flex items-start gap-4 p-4 bg-zinc-50 rounded-2xl border border-zinc-100 text-left">
                <Bell size={24} className="text-emerald-500 shrink-0 mt-1" />
                <div>
                  <h3 className="font-bold">Thông báo tức thì</h3>
                  <p className="text-sm text-zinc-500">Gửi cảnh báo qua Email và lưu trữ bằng chứng hình ảnh ngay lập tức.</p>
                </div>
              </div>
            </div>

            <button 
              onClick={handleLogin}
              disabled={isLoggingIn}
              className="w-full max-w-md py-5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl font-bold text-xl transition-all flex items-center justify-center gap-3 shadow-xl shadow-emerald-500/20 disabled:opacity-50"
            >
              {isLoggingIn ? <RefreshCw className="animate-spin" /> : <User size={24} />}
              {isLoggingIn ? "Đang kết nối..." : "Đăng nhập để bắt đầu"}
              {!isLoggingIn && <ChevronRight size={24} />}
            </button>
            
            <p className="text-xs text-zinc-400 font-medium">
              Yêu cầu tài khoản Google để đồng bộ dữ liệu và nhận thông báo.
            </p>
          </div>
        ) : !showHistory ? (
          /* Monitoring Section */
          <section className="space-y-4">
            <div className={cn(
              "relative bg-zinc-50 rounded-3xl overflow-hidden border border-zinc-100 shadow-xl transition-all duration-300",
              isFullscreen ? "fixed inset-0 z-[60] rounded-none" : "aspect-[4/3]"
            )}>
              {!isMonitoring ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center space-y-4 p-6 text-center">
                  <div className="p-6 bg-white rounded-full shadow-sm">
                    <Camera size={48} className="text-zinc-300" />
                  </div>
                  <div>
                    <h2 className="text-xl font-bold">Bật giám sát AI</h2>
                    <p className="text-zinc-500 text-sm mt-1">Hệ thống sẽ tự động phát hiện hành vi bạo lực và vật dụng nguy hiểm.</p>
                  </div>
                  <div className="w-full max-w-xs space-y-3">
                    <div className="relative">
                      <select 
                        value={selectedDeviceId}
                        onChange={(e) => {
                          const newId = e.target.value;
                          setSelectedDeviceId(newId);
                          if (isMonitoring) startCamera(newId);
                        }}
                        className="w-full bg-white border border-zinc-200 text-zinc-900 text-sm rounded-xl px-4 py-2.5 appearance-none focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                      >
                        {devices.length === 0 && externalCameras.length === 0 ? (
                          <option value="">Đang tìm camera...</option>
                        ) : (
                          <>
                            <optgroup label="Thiết bị phần cứng">
                              {devices.map((device, idx) => (
                                <option key={device.deviceId} value={device.deviceId}>
                                  {device.label || `Camera ${idx + 1}`}
                                </option>
                              ))}
                            </optgroup>
                            {externalCameras.length > 0 && (
                              <optgroup label="Camera IP / Luồng mạng">
                                {externalCameras.map((cam) => (
                                  <option key={cam.id} value={cam.id}>
                                    🌐 {cam.name}
                                  </option>
                                ))}
                              </optgroup>
                            )}
                          </>
                        )}
                      </select>
                      <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-400">
                        <Settings size={14} />
                      </div>
                    </div>
                    <button 
                      onClick={() => startCamera(selectedDeviceId)}
                      className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold transition-all flex items-center justify-center gap-2"
                    >
                      <Play size={18} fill="currentColor" />
                      Kích hoạt Giám sát
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {activeExternalUrl ? (
                    <img 
                      ref={imgRef}
                      src={activeExternalUrl}
                      alt="IP Camera Stream"
                      style={{ transform: `scale(${zoom})` }}
                      className="w-full h-full object-cover transition-transform duration-200 bg-zinc-900"
                      onError={() => {
                        showToast("Không thể kết nối Camera IP. Kiểm tra lại URL hoặc mạng Wi-Fi.", "error");
                        setActiveExternalUrl(null);
                        setIsMonitoring(false);
                      }}
                    />
                  ) : (
                    <video 
                      ref={videoRef} 
                      autoPlay 
                      playsInline 
                      muted 
                      style={{ transform: `scale(${zoom})` }}
                      className="w-full h-full object-cover transition-transform duration-200 bg-zinc-900"
                    />
                  )}
                  
                  {/* Zoom & Fullscreen Controls */}
                  <div className={cn(
                    "absolute left-4 flex items-center gap-2 z-20 transition-all duration-300",
                    isFullscreen ? "bottom-16" : "bottom-4"
                  )}>
                    <button 
                      onClick={() => setZoom(prev => Math.max(1, prev - 0.5))}
                      className="p-2 bg-white/90 backdrop-blur-md border border-zinc-200 rounded-full text-zinc-600 hover:bg-white transition-all"
                      title="Thu nhỏ"
                    >
                      <ZoomOut size={18} />
                    </button>
                    <button 
                      onClick={() => setZoom(prev => Math.min(3, prev + 0.5))}
                      className="p-2 bg-white/90 backdrop-blur-md border border-zinc-200 rounded-full text-zinc-600 hover:bg-white transition-all"
                      title="Phóng to"
                    >
                      <ZoomIn size={18} />
                    </button>
                    <button 
                      onClick={() => setIsFullscreen(!isFullscreen)}
                      className="p-2 bg-white/90 backdrop-blur-md border border-zinc-200 rounded-full text-zinc-600 hover:bg-white transition-all"
                      title={isFullscreen ? "Thu nhỏ màn hình" : "Toàn màn hình"}
                    >
                      {isFullscreen ? <Minimize size={18} /> : <Maximize size={18} />}
                    </button>
                  </div>

                  {/* School Environment Status Message */}
                  <div className={cn(
                    "absolute left-1/2 -translate-x-1/2 z-20 pointer-events-none transition-all duration-300",
                    isFullscreen ? "bottom-16" : "bottom-4"
                  )}>
                    <motion.div 
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      className={cn(
                        "px-4 py-1.5 backdrop-blur-md rounded-full border flex items-center gap-2 shadow-lg transition-colors duration-500",
                        isAbnormal 
                          ? "bg-rose-600 border-rose-500 animate-pulse" 
                          : "bg-emerald-500/80 border-emerald-400/50"
                      )}
                    >
                      {isAbnormal ? (
                        <AlertTriangle size={14} className="text-white" />
                      ) : (
                        <Shield size={14} className="text-white" />
                      )}
                      <span className="text-[11px] font-bold text-white uppercase tracking-wider whitespace-nowrap">
                        {isAbnormal ? "PHÁT HIỆN BẤT THƯỜNG - NGUY HIỂM" : "Môi trường trường học an toàn"}
                      </span>
                    </motion.div>
                  </div>
                  
                  {/* Flash Effect Overlay */}
                  <AnimatePresence>
                    {isFlashing && (
                      <motion.div 
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="absolute inset-0 bg-white z-10"
                      />
                    )}
                  </AnimatePresence>

                  {/* Daily Quota Exhausted Overlay */}
                  <AnimatePresence>
                    {isDailyQuotaExhausted && (
                      <motion.div 
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="absolute inset-0 bg-zinc-900/80 backdrop-blur-sm z-20 flex flex-col items-center justify-center p-8 text-center"
                      >
                        <div className="w-16 h-16 bg-rose-500/20 rounded-full flex items-center justify-center mb-4 border border-rose-500/30">
                          <AlertCircle size={32} className="text-rose-500" />
                        </div>
                        <h3 className="text-xl font-bold text-white mb-2">Hạn mức API đã hết</h3>
                        <p className="text-zinc-400 text-sm max-w-xs mb-6 leading-relaxed">
                          Hệ thống nhận được thông báo <b>RESOURCE_EXHAUSTED</b> từ Google. Điều này có nghĩa là tài khoản miễn phí đã dùng hết 1500 yêu cầu/ngày.
                        </p>
                        <div className="flex flex-col gap-2 w-full max-w-[240px]">
                          <button 
                            onClick={() => {
                              setIsDailyQuotaExhausted(false);
                              setIsMonitoring(true);
                              analyzeFrame(true);
                            }}
                            className="px-6 py-2 bg-white/10 text-white font-bold rounded-full hover:bg-white/20 transition-all text-sm flex items-center justify-center gap-2"
                          >
                            <RefreshCw size={16} /> Thử lại ngay
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  {/* Top Right Controls */}
                  <div className="absolute top-4 right-4 flex flex-col items-end gap-2 z-20">
                    {isFullscreen && (
                      <div className="flex items-center gap-2 mb-2">
                        <button 
                          onClick={() => setShowHistory(true)}
                          className="p-2.5 bg-black/50 backdrop-blur-md rounded-full border border-white/10 text-white hover:bg-black/70 transition-all shadow-lg"
                          title="Lịch sử cảnh báo"
                        >
                          <History size={20} />
                        </button>
                        <button 
                          onClick={() => setShowSettings(true)}
                          className="p-2.5 bg-black/50 backdrop-blur-md rounded-full border border-white/10 text-white hover:bg-black/70 transition-all shadow-lg"
                          title="Cài đặt"
                        >
                          <Settings size={20} />
                        </button>
                        <button 
                          onClick={() => setIsFullscreen(false)}
                          className="p-2.5 bg-rose-500/80 backdrop-blur-md rounded-full border border-rose-400 text-white hover:bg-rose-600 transition-all shadow-lg"
                          title="Thoát toàn màn hình"
                        >
                          <X size={20} />
                        </button>
                      </div>
                    )}

                    <div className="px-3 py-1 bg-black/50 backdrop-blur-md rounded-full border border-white/10 text-white flex items-center gap-2 shadow-lg">
                      <span className="text-[9px] uppercase font-bold tracking-tight opacity-70">API</span>
                      <span className={cn(
                        "text-xs font-mono font-bold",
                        requestsUsedToday > 1400 ? "text-rose-400" : (requestsUsedToday > 1000 ? "text-amber-400" : "text-emerald-400")
                      )}>
                        {requestsUsedToday}/1500
                      </span>
                    </div>
                    
                    {isMonitoring && !isRateLimited && isAutoMode && (
                      <div className="px-3 py-1 bg-black/50 backdrop-blur-md rounded-full border border-white/10 text-white flex items-center gap-2 shadow-lg">
                        <div className="flex items-center gap-1">
                          <span className="text-[9px] uppercase font-bold tracking-tight opacity-70">Next</span>
                        </div>
                        <span className={cn(
                          "text-xs font-mono font-bold",
                          requestsUsedToday > 1200 ? "text-amber-400" : "text-emerald-400"
                        )}>
                          {nextAnalysisIn.toFixed(1)}s
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Bottom Right Controls */}
                  <div className={cn(
                    "absolute right-4 flex items-center gap-3 z-20 transition-all duration-300",
                    isFullscreen ? "bottom-16" : "bottom-4"
                  )}>
                    {isFullscreen && (
                      <div className="relative">
                        <select 
                          value={selectedDeviceId}
                          onChange={(e) => {
                            const newId = e.target.value;
                            setSelectedDeviceId(newId);
                            startCamera(newId);
                          }}
                          className="bg-black/50 backdrop-blur-md border border-white/10 text-white text-[10px] font-bold rounded-full pl-3 pr-8 py-2.5 focus:outline-none appearance-none shadow-lg cursor-pointer hover:bg-black/70 transition-all"
                        >
                          {devices.map((device, idx) => (
                            <option key={device.deviceId} value={device.deviceId} className="bg-zinc-900 text-white">
                              {device.label || `Camera ${idx + 1}`}
                            </option>
                          ))}
                          {externalCameras.map((cam) => (
                            <option key={cam.id} value={cam.id} className="bg-zinc-900 text-white">
                              🌐 {cam.name}
                            </option>
                          ))}
                        </select>
                        <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-white/50">
                          <ChevronRight size={12} className="rotate-90" />
                        </div>
                      </div>
                    )}

                    {!isFullscreen && (
                      <div className="relative">
                        <select 
                          value={selectedDeviceId}
                          onChange={(e) => {
                            const newId = e.target.value;
                            setSelectedDeviceId(newId);
                            startCamera(newId);
                          }}
                          className="bg-white/90 backdrop-blur-md border border-zinc-200 text-zinc-900 text-[10px] font-bold rounded-full pl-3 pr-8 py-2 focus:outline-none appearance-none shadow-lg cursor-pointer hover:bg-white transition-all"
                        >
                          {devices.map((device, idx) => (
                            <option key={device.deviceId} value={device.deviceId}>
                              {device.label || `Camera ${idx + 1}`}
                            </option>
                          ))}
                        </select>
                        <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-zinc-400">
                          <ChevronRight size={12} className="rotate-90" />
                        </div>
                      </div>
                    )}

                    <button 
                      onClick={testCapture}
                      className={cn(
                        "p-3 backdrop-blur-md text-white rounded-full border shadow-lg transition-all flex items-center justify-center animate-pulse",
                        isFullscreen ? "bg-rose-600/90 border-rose-500 p-4" : "bg-rose-500/90 border-rose-400"
                      )}
                      title="Chụp ảnh bằng chứng khẩn cấp (SOS)"
                    >
                      <AlertTriangle size={isFullscreen ? 24 : 20} fill="currentColor" />
                    </button>

                    <button 
                      onClick={() => setIsAutoMode(!isAutoMode)}
                      className={cn(
                        "p-3 backdrop-blur-md rounded-full border shadow-lg transition-all flex items-center justify-center",
                        isFullscreen ? "p-4" : "",
                        isAutoMode 
                          ? (isFullscreen ? "bg-emerald-600/90 border-emerald-500 text-white" : "bg-emerald-500/90 text-white border-emerald-400") 
                          : (isFullscreen ? "bg-black/50 border-white/10 text-white" : "bg-white/90 text-zinc-600 border-zinc-200")
                      )}
                      title={isAutoMode ? "Tạm dừng phân tích tự động" : "Bật phân tích tự động"}
                    >
                      {isAutoMode ? <Pause size={isFullscreen ? 24 : 20} fill="currentColor" /> : <Play size={isFullscreen ? 24 : 20} fill="currentColor" />}
                    </button>

                    <button 
                      onClick={stopCamera}
                      className={cn(
                        "p-3 backdrop-blur-md rounded-full border shadow-lg transition-all flex items-center justify-center",
                        isFullscreen ? "bg-rose-500/20 border-rose-500/30 text-rose-500 p-4 hover:bg-rose-500 hover:text-white" : "bg-white/90 hover:bg-red-50 text-red-500 border-zinc-200"
                      )}
                      title="Dừng giám sát"
                    >
                      <Square size={isFullscreen ? 24 : 20} fill="currentColor" />
                    </button>
                  </div>

                  {/* Top Right Quota Indicator */}
                  <div className="absolute top-4 right-4 z-20 flex flex-col items-end gap-2">
                    <div className={cn(
                      "flex items-center gap-2 px-3 py-1.5 backdrop-blur-md rounded-full border shadow-sm transition-all",
                      requestsUsedToday > 1400 ? "bg-rose-50 border-rose-200" : (requestsUsedToday > 1000 ? "bg-amber-50 border-amber-200" : "bg-white/90 border-zinc-200")
                    )}>
                      <Zap size={12} className={cn(
                        requestsUsedToday > 1400 ? "text-rose-500" : (requestsUsedToday > 1000 ? "text-amber-500" : "text-emerald-500")
                      )} />
                      <div className="flex flex-col items-start leading-none">
                        <span className="text-[9px] font-bold text-zinc-400 uppercase tracking-tighter">Hạn mức API</span>
                        <span className={cn(
                          "text-[10px] font-mono font-bold",
                          requestsUsedToday > 1400 ? "text-rose-600" : (requestsUsedToday > 1000 ? "text-amber-600" : "text-emerald-700")
                        )}>
                          {requestsUsedToday} <span className="opacity-40">/ 1500</span>
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="absolute top-4 left-4 flex flex-col gap-2 z-20 max-w-[80%]">
                    <div className={cn(
                      "flex items-center gap-2 px-3 py-1.5 backdrop-blur-md rounded-full border shadow-sm self-start",
                      isRateLimited ? "bg-amber-50/90 border-amber-200" : "bg-white/90 border-zinc-200"
                    )}>
                      <div className={cn(
                        "w-2 h-2 rounded-full", 
                        isRateLimited ? "bg-amber-500 animate-pulse" : (!isAutoMode ? "bg-zinc-400" : (isAnalyzing ? "bg-emerald-500 animate-pulse" : "bg-emerald-500"))
                      )} />
                      <span className={cn(
                        "text-[10px] font-bold uppercase tracking-wider",
                        isRateLimited ? "text-amber-600" : (!isAutoMode ? "text-zinc-500" : "text-emerald-600")
                      )}>
                        {isRateLimited 
                          ? `Tạm nghỉ (${Math.floor(retryAfter / 60)}:${(retryAfter % 60).toString().padStart(2, '0')})` 
                          : (!isAutoMode ? "Đã tạm dừng AI" : (isAnalyzing ? "Đang phân tích..." : "Đang giám sát AI"))}
                      </span>
                      {isRateLimited && (
                        <button 
                          onClick={() => {
                            setIsRateLimited(false);
                            setRetryAfter(0);
                            analyzeFrame(true);
                          }}
                          className="ml-1 px-2 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-700 text-[9px] font-bold rounded-full transition-colors"
                        >
                          Thử lại
                        </button>
                      )}
                    </div>

                    <div className={cn(
                      "flex items-center gap-2 px-3 py-1.5 backdrop-blur-md rounded-full border shadow-sm self-start",
                      requestsUsedToday > 1400 ? "bg-rose-50/90 border-rose-200" : (requestsUsedToday > 1000 ? "bg-amber-50/90 border-amber-200" : "bg-emerald-50/90 border-emerald-200")
                    )}>
                      <Activity size={12} className={cn(
                        requestsUsedToday > 1400 ? "text-rose-500" : (requestsUsedToday > 1000 ? "text-amber-500" : "text-emerald-500")
                      )} />
                      <span className={cn(
                        "text-[10px] font-bold uppercase",
                        requestsUsedToday > 1400 ? "text-rose-600" : (requestsUsedToday > 1000 ? "text-amber-600" : "text-emerald-700")
                      )}>
                        {requestsUsedToday > 1400 ? "Hạn mức tới hạn" : (requestsUsedToday > 1000 ? "Hạn mức thấp" : "API Khỏe mạnh")}
                      </span>
                    </div>

                    {/* Camera Name Label (Fixed) */}
                    <div className="flex items-center gap-2 px-3 py-1.5 bg-white/90 backdrop-blur-md border border-zinc-200 rounded-full shadow-md self-start">
                      <Camera size={14} className="text-emerald-500" />
                      <span className="text-xs font-bold text-zinc-900 pr-2">
                        {cameraName}
                      </span>
                    </div>
                  </div>
                </>
              )}
              <canvas ref={canvasRef} className="hidden" />
            </div>

            {lastAnalysis && (
              <motion.div 
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-4 bg-zinc-50 rounded-2xl border border-zinc-100 flex items-center gap-3"
              >
                <Info size={20} className="text-emerald-500 shrink-0" />
                <p className="text-sm font-medium text-zinc-700">{lastAnalysis}</p>
              </motion.div>
            )}
          </section>
        ) : (
          /* History Section (Profile) */
          <section className="space-y-4">
            <div className="flex items-center justify-between px-2">
              <h2 className="text-lg font-bold flex items-center gap-2">
                <History size={20} className="text-emerald-500" />
                Lịch sử cảnh báo
              </h2>
              <div className="flex items-center gap-2">
                {alerts.length > 0 && (
                  <>
                    <button 
                      onClick={() => setShowClearConfirm(true)}
                      disabled={isClearingHistory}
                      className={cn(
                        "flex items-center gap-1.5 px-3 py-1 bg-rose-50 text-rose-600 text-[10px] font-bold rounded-full border border-rose-100 hover:bg-rose-100 transition-colors",
                        isClearingHistory && "opacity-50 cursor-not-allowed"
                      )}
                    >
                      {isClearingHistory ? <RefreshCw size={12} className="animate-spin" /> : <Trash2 size={12} />}
                      {isClearingHistory ? "Đang xóa..." : "Xóa tất cả"}
                    </button>
                    <span className="bg-zinc-100 text-zinc-500 text-[10px] px-2 py-1 rounded-full font-bold">
                      {alerts.length} bản ghi
                    </span>
                  </>
                )}
              </div>
            </div>

            {isFirestoreQuotaExceeded && !hasShownQuotaWarning && (
              <motion.div 
                initial={{ opacity: 0, y: -10 }}
                animate={{ opacity: 1, y: 0 }}
                className="p-4 bg-rose-50 border border-rose-100 rounded-2xl flex flex-col gap-3"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle className="text-rose-500 shrink-0 mt-0.5" size={18} />
                  <div className="space-y-1">
                    <p className="text-sm font-bold text-rose-700">Hạn mức dữ liệu Firestore đã hết</p>
                    <p className="text-xs text-rose-600 leading-relaxed">
                      Tài khoản miễn phí đã đạt giới hạn đọc dữ liệu trong ngày. Lịch sử cảnh báo có thể không hiển thị đầy đủ cho đến khi hạn mức được đặt lại.
                    </p>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button 
                    onClick={retryFirestore}
                    className="flex-1 py-2 bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2"
                  >
                    <RefreshCw size={14} /> Thử lại
                  </button>
                  <button 
                    onClick={() => setHasShownQuotaWarning(true)}
                    className="px-4 py-2 bg-zinc-200 hover:bg-zinc-300 text-zinc-600 text-xs font-bold rounded-xl transition-all"
                  >
                    Đóng
                  </button>
                </div>
              </motion.div>
            )}
            
            <div className="space-y-6">
              {Object.keys(groupedAlerts).length === 0 ? (
                <div className="p-12 text-center bg-zinc-50 rounded-3xl border border-dashed border-zinc-200">
                  <div className="flex justify-center mb-4 text-zinc-200">
                    <History size={48} />
                  </div>
                  <p className="text-zinc-400 text-sm">Chưa có dữ liệu cảnh báo</p>
                </div>
              ) : (
                Object.entries(groupedAlerts).sort((a, b) => b[0].localeCompare(a[0])).map(([dateKey, dayAlerts]: [string, any]) => (
                  <div key={dateKey} className="space-y-3">
                    <div className="flex items-center gap-3">
                      <div className="h-px flex-1 bg-zinc-100" />
                      <span className="text-[10px] font-bold text-zinc-400 uppercase tracking-widest">
                        {new Date(dateKey).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })}
                      </span>
                      <div className="h-px flex-1 bg-zinc-100" />
                    </div>
                    <div className="space-y-3">
                      {dayAlerts.sort((a: any, b: any) => (b.timestamp?.toMillis() || 0) - (a.timestamp?.toMillis() || 0)).map((alert: any) => (
                        <motion.div 
                          key={alert.id}
                          initial={{ opacity: 0, scale: 0.95 }}
                          animate={{ opacity: 1, scale: 1 }}
                          className={cn(
                            "p-4 rounded-2xl border flex items-start gap-4 transition-all",
                            alert.severity === 'CRITICAL' ? "bg-red-50 border-red-100" : "bg-white border-zinc-100 shadow-sm"
                          )}
                        >
                          <div className={cn(
                            "p-2 rounded-xl shrink-0",
                            alert.severity === 'CRITICAL' ? "bg-red-500 text-white" : "bg-zinc-100 text-zinc-400"
                          )}>
                            <Camera size={18} />
                          </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center justify-between mb-1">
                                <h4 className="font-bold text-lg text-zinc-900 leading-tight">
                                  {alert.type === 'SOS_MANUAL' ? 'SOS Khẩn cấp' : 'Phát hiện tự động'}
                                </h4>
                                <div className="flex gap-1.5 ml-auto">
                                  <button 
                                    onClick={() => deleteAlert(alert.id)}
                                    className="p-1.5 text-zinc-300 hover:text-rose-500 transition-colors"
                                    title="Xóa cảnh báo"
                                  >
                                    <Trash2 size={14} />
                                  </button>
                                </div>
                              </div>

                              <div className="flex flex-col gap-1 mb-3">
                                <div className="flex items-center gap-1.5 text-zinc-500 text-xs font-medium">
                                  <Clock size={12} className="text-zinc-400" />
                                  <span>
                                    {alert.timestamp?.toDate().toLocaleString('vi-VN', { 
                                      hour: '2-digit', 
                                      minute: '2-digit',
                                      day: '2-digit',
                                      month: '2-digit',
                                      year: 'numeric'
                                    })}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 text-zinc-500 text-xs font-medium truncate">
                                  <MapPin size={12} className="text-zinc-400" />
                                  <span className="truncate">{alert.location?.cameraName || "Camera không xác định"}</span>
                                </div>
                              </div>

                              <div className="flex items-center gap-2 mb-2">
                                <div className={cn(
                                  "px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider",
                                  alert.severity === 'CRITICAL' ? "bg-red-500 text-white" :
                                  alert.severity === 'HIGH' ? "bg-orange-500 text-white" :
                                  alert.severity === 'MEDIUM' ? "bg-blue-500 text-white" : "bg-zinc-500 text-white"
                                )}>
                                  {alert.severity === 'CRITICAL' ? 'Nguy hiểm' : 
                                   alert.severity === 'HIGH' ? 'Cao' : 
                                   alert.severity === 'MEDIUM' ? 'Bình thường' : 'Thấp'}
                                </div>
                              </div>
                              <p className="text-base text-zinc-500 mb-3 whitespace-pre-wrap">{alert.description}</p>
                            
                            {alert.evidenceImage && (
                              <div 
                                className="rounded-xl overflow-hidden border border-zinc-100 bg-zinc-50 cursor-pointer group relative"
                                onClick={() => setExpandedImage(alert.evidenceImage)}
                              >
                                <img 
                                  src={alert.evidenceImage} 
                                  alt="Bằng chứng" 
                                  className="w-full h-40 object-cover transition-transform group-hover:scale-105"
                                  referrerPolicy="no-referrer"
                                />
                                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 flex items-center justify-center transition-all">
                                  <Maximize size={24} className="text-white opacity-0 group-hover:opacity-100 drop-shadow-md" />
                                </div>
                              </div>
                            )}
                          </div>
                        </motion.div>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </main>

      {/* Bottom Navigation */}
      <nav className={cn(
        "fixed bottom-0 left-0 right-0 bg-white/80 backdrop-blur-md border-t border-zinc-100 px-6 py-2.5 flex items-center justify-around transition-all",
        isFullscreen ? "z-[80] shadow-[0_-10px_30px_rgba(0,0,0,0.1)]" : "z-50"
      )}>
        <button 
          onClick={() => setShowHistory(false)}
          className={cn(
            "flex flex-col items-center gap-0.5 transition-colors min-w-[64px]",
            !showHistory ? "text-emerald-500" : "text-zinc-400 hover:text-zinc-600"
          )}
        >
          <Shield size={20} />
          <span className="text-[10px] font-bold uppercase tracking-wider">Giám sát</span>
        </button>
        <button 
          onClick={() => setShowHistory(true)}
          className={cn(
            "flex flex-col items-center gap-0.5 transition-colors min-w-[64px]",
            showHistory ? "text-emerald-500" : "text-zinc-400 hover:text-zinc-600"
          )}
        >
          <User size={20} />
          <span className="text-[10px] font-bold uppercase tracking-wider">Hồ sơ</span>
        </button>
        <button 
          onClick={() => setShowSettings(true)}
          className="flex flex-col items-center gap-0.5 text-zinc-400 hover:text-zinc-600 transition-colors min-w-[64px]"
        >
          <Settings size={20} />
          <span className="text-[10px] font-bold uppercase tracking-wider">Cài đặt</span>
        </button>
      </nav>

      {/* Settings Modal */}
      <AnimatePresence>
        {showSettings && (
          <div className="fixed inset-0 z-[100] flex items-center justify-center p-6">
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setShowSettings(false)}
              className="absolute inset-0 bg-black/80 backdrop-blur-sm"
            />
            <motion.div 
              initial={{ scale: 0.9, opacity: 0, y: 20 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.9, opacity: 0, y: 20 }}
              className="relative w-full max-w-sm bg-white border border-zinc-100 rounded-3xl p-6 shadow-2xl max-h-[85vh] flex flex-col"
            >
              <div className="flex items-center gap-3 mb-6 shrink-0">
                <div className="p-2 bg-emerald-500/10 text-emerald-500 rounded-xl">
                  <Settings size={20} />
                </div>
                <h3 className="text-xl font-bold text-zinc-900">Cài đặt hệ thống</h3>
              </div>

              <div className="space-y-4 overflow-y-auto pr-2 custom-scrollbar flex-1">
                <div>
                  <label className="block text-xs font-bold text-zinc-400 uppercase tracking-widest mb-2">
                    Danh sách Email nhận cảnh báo
                  </label>
                  <div className="space-y-2 max-h-40 overflow-y-auto pr-2 custom-scrollbar">
                    {managerEmails.map((email, idx) => (
                      <div key={idx} className="flex gap-2">
                        <input 
                          type="email"
                          value={email}
                          onChange={(e) => {
                            const newEmails = [...managerEmails];
                            newEmails[idx] = e.target.value;
                            setManagerEmails(newEmails);
                          }}
                          className="flex-1 bg-zinc-50 border border-zinc-100 rounded-xl px-3 py-2 text-xs focus:outline-none focus:border-emerald-500 transition-colors"
                        />
                        <button 
                          onClick={() => setManagerEmails(managerEmails.filter((_, i) => i !== idx))}
                          className="p-2 text-zinc-400 hover:text-rose-500 transition-colors"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                  <button 
                    onClick={() => setManagerEmails([...managerEmails, ''])}
                    className="mt-2 w-full py-2 border border-dashed border-zinc-200 rounded-xl text-[10px] font-bold text-zinc-400 hover:text-zinc-600 hover:border-zinc-300 transition-all flex items-center justify-center gap-2"
                  >
                    <Plus size={14} /> Thêm email mới
                  </button>
                </div>

                <div className="p-3 bg-emerald-50 rounded-2xl border border-emerald-100">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-emerald-600 uppercase">Chế độ thông báo:</span>
                    <span className={cn(
                      "text-[10px] font-bold px-2 py-0.5 rounded-full",
                      managerEmails.filter(e => e.trim().includes('@')).length > 0 
                        ? "bg-emerald-500 text-white" 
                        : "bg-zinc-200 text-zinc-500"
                    )}>
                      {managerEmails.filter(e => e.trim().includes('@')).length > 0 ? "Email & Lịch sử" : "Chỉ lưu lịch sử"}
                    </span>
                  </div>
                  <p className="text-[9px] text-emerald-600/70 mt-1">
                    {managerEmails.filter(e => e.trim().includes('@')).length > 0 
                      ? "Hệ thống sẽ gửi email cho danh sách trên khi có sự cố." 
                      : "Thêm email để nhận thông báo tức thì qua hòm thư."}
                  </p>
                </div>
                
                <button 
                  onClick={sendTestEmail}
                  disabled={isSendingTest}
                  className="w-full py-2 px-4 bg-zinc-100 hover:bg-zinc-200 text-zinc-600 disabled:opacity-50 rounded-xl text-xs font-bold transition-colors flex items-center justify-center gap-2"
                >
                  {isSendingTest ? "Đang gửi..." : "Gửi thử email thông báo"}
                </button>

                {emailStatus && (
                  <div className={cn(
                    "p-3 rounded-xl border space-y-2",
                    emailStatus.configured ? "bg-zinc-50 border-zinc-100" : "bg-amber-50 border-amber-100"
                  )}>
                    <div className="flex items-center justify-between">
                      <p className="text-[10px] font-bold text-zinc-400 uppercase">Cấu hình Server:</p>
                      {!emailStatus.configured && (
                        <span className="text-[9px] font-bold text-amber-600 flex items-center gap-1">
                          <AlertTriangle size={10} /> Chưa cấu hình Secrets
                        </span>
                      )}
                    </div>
                    <div className="flex justify-between text-[10px]">
                      <span className="text-zinc-500">Email gửi:</span>
                      <span className="text-zinc-700 font-mono">{emailStatus.user}</span>
                    </div>
                    <div className="flex justify-between text-[10px]">
                      <span className="text-zinc-500">Mật khẩu:</span>
                      <span className={cn("font-mono", emailStatus.isAppPassFormat ? "text-emerald-600" : "text-amber-600")}>
                        {emailStatus.passLength} ký tự {emailStatus.isAppPassFormat ? "(OK)" : "(Sai định dạng)"}
                      </span>
                    </div>
                  </div>
                )}

                <div className="p-4 bg-zinc-50 rounded-2xl border border-zinc-100">
                  <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-2">
                      <RefreshCw size={16} className="text-zinc-400" />
                      <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Tần suất phân tích</span>
                    </div>
                    <span className="text-xs font-bold text-emerald-600 px-2 py-1 bg-emerald-50 rounded-lg">
                      {analysisInterval} giây
                    </span>
                  </div>
                  <input 
                    type="range"
                    min="5"
                    max="120"
                    step="5"
                    value={analysisInterval}
                    onChange={(e) => setAnalysisInterval(parseInt(e.target.value, 10))}
                    className="w-full h-1.5 bg-zinc-200 rounded-full appearance-none cursor-pointer accent-emerald-500 mb-2"
                  />
                  <div className="flex justify-between text-[10px] text-zinc-400 font-bold px-1">
                    <span>5s</span>
                    <span>30s</span>
                    <span>60s</span>
                    <span>120s</span>
                  </div>
                  <p className="mt-3 text-[10px] text-zinc-500 italic">
                    * Tần suất càng cao sẽ tiêu tốn hạn mức API nhanh hơn. Khuyên dùng: 15-30 giây.
                  </p>
                </div>

                <div className="p-4 bg-zinc-50 rounded-2xl border border-zinc-100">
                  <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                      <Bell size={16} className="text-zinc-400" />
                      <div>
                        <p className="text-xs font-bold uppercase tracking-widest text-zinc-500 leading-none mb-1">Âm thanh cảnh báo</p>
                        <p className="text-[9px] text-zinc-400">Phát còi báo khi có nguy hiểm</p>
                      </div>
                    </div>
                    <button 
                      onClick={() => setIsAudioAlertEnabled(!isAudioAlertEnabled)}
                      className={cn(
                        "w-12 h-6 rounded-full p-1 transition-all duration-300",
                        isAudioAlertEnabled ? "bg-emerald-500" : "bg-zinc-300"
                      )}
                    >
                      <div className={cn(
                        "w-4 h-4 bg-white rounded-full shadow-sm transition-transform duration-300",
                        isAudioAlertEnabled ? "translate-x-6" : "translate-x-0"
                      )} />
                    </button>
                  </div>

                  {isAudioAlertEnabled && (
                    <div className="space-y-3 mt-3 pt-3 border-t border-zinc-200/50">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-zinc-400 uppercase">Nguồn âm thanh</span>
                        {customAudioUrl && (
                          <button 
                            onClick={() => {
                              setCustomAudioUrl(null);
                              setCustomAudioName(null);
                              showToast("Đã khôi phục âm thanh mặc định", "success");
                            }}
                            className="text-[9px] font-bold text-rose-500 uppercase hover:underline"
                          >
                            Xóa tùy chỉnh
                          </button>
                        )}
                      </div>
                      
                      <input 
                        type="file" 
                        ref={fileInputRef}
                        accept="audio/*"
                        onChange={handleFileChange}
                        className="hidden"
                      />

                      <button 
                        onClick={() => fileInputRef.current?.click()}
                        className="w-full py-2.5 px-4 bg-white border border-zinc-200 rounded-xl flex items-center justify-between gap-3 hover:bg-zinc-50 transition-all border-dashed"
                      >
                        <div className="flex items-center gap-2 overflow-hidden">
                          <Music size={14} className="text-emerald-500 shrink-0" />
                          <span className="text-xs font-medium text-zinc-600 truncate">
                            {customAudioName || "Sử dụng âm thanh mặc định"}
                          </span>
                        </div>
                        <div className="bg-zinc-100 px-2 py-1 rounded-md">
                          <span className="text-[9px] font-bold text-zinc-500 uppercase">Tải lên</span>
                        </div>
                      </button>
                      
                      <p className="text-[9px] text-zinc-400 leading-tight">
                        * Hỗ trợ tệp MP3, WAV, OGG (Tối đa 700KB). Âm thanh sẽ tự động lặp lại nếu được kích hoạt.
                      </p>
                    </div>
                  )}
                </div>

                  <div className="p-4 bg-zinc-50 rounded-2xl border border-zinc-100">
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <AlertCircle size={16} className="text-zinc-400" />
                        <span className="text-xs font-bold uppercase tracking-widest text-zinc-500">Hạn mức & Hiệu năng API</span>
                      </div>
                      <span className={cn(
                        "text-xs font-mono font-bold",
                        requestsUsedToday > 1400 ? "text-rose-500" : (requestsUsedToday > 1000 ? "text-amber-500" : "text-emerald-600")
                      )}>
                        {requestsUsedToday} / 1500
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-zinc-200 rounded-full overflow-hidden mb-3">
                      <div 
                        className={cn(
                          "h-full transition-all duration-500",
                          requestsUsedToday > 1400 ? "bg-rose-500" : (requestsUsedToday > 1000 ? "bg-amber-500" : "bg-emerald-500")
                        )}
                        style={{ width: `${Math.min(100, (requestsUsedToday / 1500) * 100)}%` }}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 mb-3">
                      <div className="bg-white p-2 rounded-xl border border-zinc-100">
                        <p className="text-[8px] font-bold text-zinc-400 uppercase mb-0.5">Thành công</p>
                        <p className="text-xs font-bold text-emerald-600">{requestsSuccessToday}</p>
                      </div>
                      <div className="bg-white p-2 rounded-xl border border-zinc-100">
                        <p className="text-[8px] font-bold text-zinc-400 uppercase mb-0.5">Lỗi / Hạn chế</p>
                        <p className="text-xs font-bold text-rose-500">{requestsErrorToday}</p>
                      </div>
                    </div>

                    <p className="text-[10px] text-zinc-500 leading-relaxed italic">
                      {requestsUsedToday > 1400 
                        ? "Hạn mức sắp hết! Hệ thống đã tự động chuyển sang chế độ **2 phút/lần** để duy trì giám sát." 
                        : requestsUsedToday > 1200 
                          ? "Sử dụng cao! Hệ thống đã tự động chuyển sang chế độ **60 giây/lần** để tiết kiệm hạn mức."
                          : "Tài khoản miễn phí có hạn mức 1500 yêu cầu/ngày. Hệ thống tự động tối ưu tần suất để đảm bảo hoạt động liên tục."}
                    </p>
                    
                    {isDailyQuotaExhausted && (
                      <button 
                        onClick={() => {
                          setIsDailyQuotaExhausted(false);
                          setRequestsUsedToday(0);
                          setRequestsSuccessToday(0);
                          setRequestsErrorToday(0);
                          showToast("Đã đặt lại hạn mức. Hệ thống sẽ thử lại.", "success");
                        }}
                        className="mt-3 w-full py-2 bg-rose-500 text-white text-[10px] font-bold rounded-xl hover:bg-rose-600 transition-all flex items-center justify-center gap-2 shadow-lg shadow-rose-200"
                      >
                        <RefreshCw size={14} /> Khôi phục lượt dùng (Reset)
                      </button>
                    )}
                  </div>
                </div>

              <div className="flex gap-3 mt-8 shrink-0">
                <button 
                  onClick={() => setShowSettings(false)}
                  className="flex-1 px-4 py-3 rounded-2xl bg-zinc-100 font-bold text-sm text-zinc-600 hover:bg-zinc-200 transition-colors"
                >
                  Hủy
                </button>
                <button 
                  onClick={saveSettings}
                  className="flex-1 px-4 py-3 rounded-2xl bg-emerald-600 text-white font-bold text-sm hover:bg-emerald-500 transition-colors"
                >
                  Lưu lại
                </button>
              </div>
            </motion.div>
          </div>
        )}

        {expandedImage && (
          <div 
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4 md:p-10 backdrop-blur-sm"
            onClick={() => setExpandedImage(null)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              className="relative max-w-5xl w-full max-h-full flex items-center justify-center"
              onClick={(e) => e.stopPropagation()}
            >
              <button 
                className="absolute -top-12 right-0 p-3 bg-white/10 hover:bg-white/20 text-white rounded-full transition-colors"
                onClick={() => setExpandedImage(null)}
              >
                <X size={24} />
              </button>
              <img 
                src={expandedImage} 
                alt="Bằng chứng phóng lớn" 
                className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain border border-white/10"
                referrerPolicy="no-referrer"
              />
              <div className="absolute -bottom-12 left-1/2 -translate-x-1/2 flex items-center gap-4">
                <a 
                  href={expandedImage} 
                  download="evidence.jpg"
                  className="px-6 py-2.5 bg-white text-zinc-900 rounded-full font-bold text-sm shadow-lg hover:bg-zinc-100 transition-colors flex items-center gap-2"
                  onClick={(e) => e.stopPropagation()}
                >
                  Tải xuống
                </a>
              </div>
            </motion.div>
          </div>
        )}

        {showClearConfirm && (
          <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/60 backdrop-blur-md p-6">
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="bg-white rounded-[32px] p-8 max-w-sm w-full shadow-2xl border border-zinc-100 text-center"
            >
              <div className="w-16 h-16 bg-rose-100 text-rose-600 rounded-full flex items-center justify-center mx-auto mb-6">
                <Trash2 size={32} />
              </div>
              <h3 className="text-xl font-bold text-zinc-900 mb-2">Xóa toàn bộ lịch sử?</h3>
              <p className="text-zinc-500 text-sm mb-8 leading-relaxed">
                Hành động này sẽ xóa vĩnh viễn tất cả {alerts.length} bản ghi cảnh báo. Bạn không thể hoàn tác sau khi thực hiện.
              </p>
              <div className="flex flex-col gap-3">
                <button 
                  onClick={clearAllHistory}
                  disabled={isClearingHistory}
                  className="w-full py-4 bg-rose-600 hover:bg-rose-500 text-white font-bold rounded-2xl transition-all shadow-lg shadow-rose-200 flex items-center justify-center gap-2"
                >
                  {isClearingHistory && <RefreshCw size={18} className="animate-spin" />}
                  {isClearingHistory ? "Đang thực hiện..." : "Xác nhận xóa hết"}
                </button>
                <button 
                  onClick={() => setShowClearConfirm(false)}
                  disabled={isClearingHistory}
                  className="w-full py-4 bg-zinc-100 hover:bg-zinc-200 text-zinc-600 font-bold rounded-2xl transition-all"
                >
                  Bỏ qua
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
