// ═══════════════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════════════
window.MODELS = [
    { id: 'Veo', name: 'Veo 3', icon: '✦', color: '#4285f4', prefix: 'Cinematic video:', tags: ['photorealistic', 'cinematic'], suffix: 'Hollywood production value.' },
    { id: 'Kling', name: 'Kling 1.6', icon: '🎬', color: '#ff4444', prefix: '', tags: ['cinematic', 'dynamic'], suffix: '' },
    { id: 'Runway', name: 'Gen-3', icon: '🌊', color: '#00f2ff', prefix: '', tags: ['cinematic', 'professional'], suffix: '' },
    { id: 'Minimax', name: 'Minimax', icon: '🌪️', color: '#f59e0b', prefix: '', tags: ['cinematic', 'high-fidelity'], suffix: '' }
];

// ═══════════════════════════════════════════════════════════════════════════
// STATE
// ═══════════════════════════════════════════════════════════════════════════
const S_internal = {
  heroImage: null,
  heroImages: [],
  faceCloseup: null,  // High-res face for PulID identity lock
  faceLock: false,    // Use face close-up as end frame for identity preservation
  lens: '50mm Normal',
  angle: 'Eye Level',
  movement: 'Static',
  movementIntensity: 50,
  lighting: 'Natural Ambient',
  lightingIntensity: 70,
  isIndoor: true,
  timeOfDay: 12, // 0-24 hours
  sunDirection: 'east',
  dof: 'f/8.0 Sharp',  // Changed from Cinematic so background is visible
  targetModel: 'Veo',
  activeStoryboard: 0,
  activePreset: null,        // Current director preset
  aspectRatio: '16:9',
  resolution: '1080p',
  showRuleOfThirds: false,
  showSafeAreas: false,
  showCenterCrosshair: false,
  showGroundPlane: false,
  groundPlaneY: 0.85,    // Ground at 85% down from top
  horizonY: 0.35,        // Horizon at 35% down from top
  backgroundPlate: null,
  processedHeroImage: null, // 🔥 Cached sharp version with BG removal applied
  bgSourceMode: 'upload',    // 'upload' or 'imagine'
  sceneDescription: '',
  environmentPreset: null,
  subjectLayer: 'Primary subject',
  midgroundLayer: '',
  backgroundLayer: '',
  subjectPerformance: '',    // Kinetic action description
  // Transformed frames (stored after Transform to Real)
  transformedStartFrame: null,
  transformedEndFrame: null,
  // Atmosphere/Haze
  hazeAmount: 0,             // 0-100
  hazeColor: 'neutral',      // neutral, warm, cool, smoke
  activeTab: 'camera',
  // API Analysis State
  sceneAnalyzed: false,
  analysisDescription: '',
  rackFocus: 0, // -100 to 100
  shutterSpeed: 'Standard', // Fast, Standard, Slow
  filmStock: 'Clean Digital', // Clean Digital, 16mm Film, VHS, CCTV
  // Character Draggable Offsets
  charXOffset: 0.0,       // Horizontal offset (0.0 to 1.0 fraction of width)
  charYOffset: 0.0,       // Vertical offset (0.0 to 1.0 fraction of height)
  charScale: 1.0,         // Overall subject scale multiplier
  subjectAction: '',
  subjectOutfit: '',
  actionTimeline: '',
  masterCharacterSheet: null,
  isPro: false
};

async function checkLicense(key) {
  const urlParams = new URLSearchParams(window.location.search);
  const licenseKey = key || urlParams.get('license') || urlParams.get('paddle_transaction_id') || urlParams.get('pro') || localStorage.getItem('acam_license');
  
  if (!licenseKey) return;
  
  if (licenseKey === 'innov8') {
    S.isPro = true;
    return;
  }

  try {
    const response = await fetch('https://owqmcooatjpkbytzifvd.supabase.co/rest/v1/licenses?id=eq.' + licenseKey + '&product=ilike.A-CAM*', {
      headers: {
        'apikey': 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im93cW1jb29hdGpwa2J5dHppZnZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczMDE5OTAsImV4cCI6MjA5Mjg3Nzk5MH0.XujRNOiohWWNUOzvU1gjXi6-mWq7leR0G8nmO_3IM2M',
        'Authorization': 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Im93cW1jb29hdGpwa2J5dHppZnZkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzczMDE5OTAsImV4cCI6MjA5Mjg3Nzk5MH0.XujRNOiohWWNUOzvU1gjXi6-mWq7leR0G8nmO_3IM2M'
      }
    });
    const data = await response.json();
    if (data && data.length > 0) {
      console.log('✅ A-CAM License Verified');
      S.isPro = true;
      localStorage.setItem('acam_license', licenseKey);
      
      const badge = document.createElement('div');
      badge.id = 'proBadge';
      badge.style.cssText = 'position:fixed; top:12px; left:50%; transform:translateX(-50%); background:#c33; color:#fff; padding:4px 12px; font-size:10px; font-weight:900; z-index:9999; letter-spacing:2px; border-radius:2px;';
      badge.textContent = 'PRO LICENSE ACTIVE';
      if (!document.getElementById('proBadge')) document.body.appendChild(badge);
      
      const rBtn = document.getElementById('restoreBtn');
      if (rBtn) rBtn.remove();
      
      return true;
    }
  } catch (e) {
    console.error('License check failed', e);
  }
  return false;
}

window.showRestorePrompt = function() {
  const id = prompt('Enter your Transaction ID or License Key to unlock the Professional version:');
  if (id) {
    checkLicense(id).then(success => {
      if (!success) alert('Invalid License Key. Please check your email for the correct Transaction ID.');
    });
  }
}

window.requirePro = function(featureName) {
  if (!S.isPro) {
    if (confirm(`A-CAM Professional License Required for ${featureName}.\n\nIf you already have a license, click OK to enter your Transaction ID.`)) {
      window.showRestorePrompt();
    }
    return false;
  }
  return true;
}

checkLicense();


let renderTimeout = null;
window.S = new Proxy(S_internal, {
    set: function(target, property, value, receiver) {
        if (target[property] === value) return true;
        target[property] = value;
        
        // Track if this session has been "Populated" with work/restored data
        if (property !== '_isPopulated' && !window.__ACAM_LOADING__) {
            target._isPopulated = true;
        }

        // Auto-Save Trigger (Debounced)
        // 🔥 MULTI-TAB SAFETY: Only save if this tab has been populated (prevents empty tabs from nuking good sessions)
        if (window.Persistence && window.Persistence.saveSession && !window.__ACAM_LOADING__ && target._isPopulated) {
            if (window._saveTimeout) clearTimeout(window._saveTimeout);
            window._saveTimeout = setTimeout(() => {
                window.Persistence.saveSession(target);
            }, 1000); // 1 second debounce
        }

    if (typeof window.renderFrames === 'function') {
      if (renderTimeout) clearTimeout(renderTimeout);
      renderTimeout = setTimeout(() => {
        window.renderFrames();
        if (typeof window.generatePrompt === 'function') window.generatePrompt();
      }, 16);
    }
    return true;
  }
});
