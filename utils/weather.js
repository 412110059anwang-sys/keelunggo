// KeelungGo・雨都智行 — Unified Weather, Places & Routes Service
// Priority for Weather:
//   1. Google Weather API (if user saves a Google API key in browser localStorage)
//   2. Taiwan CWA Open Data F-D0047-049 (if user saves a CWA Authorization key)
//   3. Open-Meteo live Keelung API (free, no key required)
//   4. Demo Simulation Overrides
// Security: NO API keys are ever hardcoded in source files. Keys stay strictly in localStorage.
(function () {
  const KEELUNG_LAT = 25.1276;
  const KEELUNG_LNG = 121.7392;
  const CWA_ENDPOINT = 'https://opendata.cwa.gov.tw/api/v1/rest/datastore/F-D0047-049';
  const GOOGLE_WEATHER_ENDPOINT = 'https://weather.googleapis.com/v1/currentConditions:lookup';
  const GOOGLE_PLACES_ENDPOINT = 'https://places.googleapis.com/v1/places:searchText';
  const GOOGLE_ROUTES_ENDPOINT = 'https://routes.googleapis.com/directions/v2:computeRoutes';

  const CWA_KEY_STORAGE = 'keelunggo_cwa_api_key';
  const GOOGLE_KEY_STORAGE = 'keelunggo_google_api_key';
  const GOOGLE_RATINGS_CACHE = 'keelunggo_google_ratings_v1';

  const SIM_SCENARIOS = {
    sunny: {
      scenario: 'sunny',
      source: 'sim',
      temp: 24,
      rainProb: 10,
      windKmh: 11,
      weatherCode: 1,
      conditionZh: '晴時多雲',
      conditionEn: 'Partly Cloudy'
    },
    light_rain: {
      scenario: 'light_rain',
      source: 'sim',
      temp: 20,
      rainProb: 45,
      windKmh: 18,
      weatherCode: 61,
      conditionZh: '局部短暫小雨',
      conditionEn: 'Light Showers'
    },
    heavy_rain: {
      scenario: 'heavy_rain',
      source: 'sim',
      temp: 18,
      rainProb: 90,
      windKmh: 34,
      weatherCode: 65,
      conditionZh: '強陣風大雨警報',
      conditionEn: 'Heavy Rain & Gusts'
    }
  };

  function getSavedCwaKey() {
    try { return (localStorage.getItem(CWA_KEY_STORAGE) || '').trim(); } catch (e) { return ''; }
  }
  function saveCwaKey(key) {
    try {
      const cleaned = (key || '').trim();
      if (cleaned) localStorage.setItem(CWA_KEY_STORAGE, cleaned);
      else localStorage.removeItem(CWA_KEY_STORAGE);
    } catch (e) {}
  }

  function getSavedGoogleKey() {
    try { return (localStorage.getItem(GOOGLE_KEY_STORAGE) || '').trim(); } catch (e) { return ''; }
  }
  function saveGoogleKey(key) {
    try {
      const cleaned = (key || '').trim();
      if (cleaned) localStorage.setItem(GOOGLE_KEY_STORAGE, cleaned);
      else localStorage.removeItem(GOOGLE_KEY_STORAGE);
    } catch (e) {}
  }

  function getCachedGoogleRatings() {
    try {
      const raw = localStorage.getItem(GOOGLE_RATINGS_CACHE);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }
  function saveCachedGoogleRatings(map) {
    try { localStorage.setItem(GOOGLE_RATINGS_CACHE, JSON.stringify(map)); } catch (e) {}
  }

  function describeWmoCode(code) {
    if (code === 0) return { zh: '晴朗無雲', en: 'Clear Sky' };
    if (code <= 2) return { zh: '晴時多雲', en: 'Partly Cloudy' };
    if (code === 3) return { zh: '陰天多雲', en: 'Overcast' };
    if (code >= 45 && code <= 48) return { zh: '霧或薄霧', en: 'Foggy' };
    if (code >= 51 && code <= 57) return { zh: '毛毛細雨', en: 'Drizzle' };
    if (code >= 61 && code <= 63) return { zh: '陣雨', en: 'Rain' };
    if (code >= 64 && code <= 67) return { zh: '大雨／強降雨', en: 'Heavy Rain' };
    if (code >= 80 && code <= 82) return { zh: '局部陣雨', en: 'Rain Showers' };
    if (code >= 95) return { zh: '雷陣雨', en: 'Thunderstorm' };
    return { zh: '多雲', en: 'Cloudy' };
  }

  function mapGoogleTypeToCode(type, rainProb) {
    const t = String(type || '').toUpperCase();
    if (t.includes('THUNDER')) return 95;
    if (t.includes('HEAVY_RAIN') || rainProb >= 70) return 65;
    if (t.includes('RAIN') || t.includes('SHOWER') || t.includes('DRIZZLE') || rainProb >= 30) return 61;
    if (t.includes('CLEAR') || t.includes('SUNNY')) return 0;
    if (t.includes('PARTLY_CLOUDY')) return 1;
    if (t.includes('CLOUDY') || t.includes('OVERCAST')) return 3;
    return 2;
  }

  function mapCwaWxToEn(wxText) {
    if (!wxText) return 'Cloudy';
    if (wxText.includes('雷')) return 'Thunderstorm';
    if (wxText.includes('豪雨') || wxText.includes('大雨')) return 'Heavy Rain';
    if (wxText.includes('雨')) return 'Rain Showers';
    if (wxText.includes('陰')) return 'Overcast';
    if (wxText.includes('晴') && wxText.includes('雲')) return 'Partly Cloudy';
    if (wxText.includes('晴')) return 'Clear Sky';
    if (wxText.includes('霧')) return 'Foggy';
    return 'Cloudy';
  }

  function mapCwaWxToCode(wxText, rainProb) {
    if (wxText && wxText.includes('雷')) return 95;
    if (rainProb >= 70 || (wxText && wxText.includes('大雨'))) return 65;
    if (rainProb >= 30 || (wxText && wxText.includes('雨'))) return 61;
    if (wxText && wxText.includes('陰')) return 3;
    if (wxText && wxText.includes('晴') && wxText.includes('雲')) return 1;
    if (wxText && wxText.includes('晴')) return 0;
    return 2;
  }

  // ====== 1. Google Weather API ======
  async function fetchGoogleKeelungWeather(apiKey) {
    const key = (apiKey || '').trim();
    if (!key) {
      return { ok: false, message: '尚未輸入 Google API 金鑰。' };
    }
    const urlZh = `${GOOGLE_WEATHER_ENDPOINT}?key=${encodeURIComponent(key)}&location.latitude=${KEELUNG_LAT}&location.longitude=${KEELUNG_LNG}&languageCode=zh-Hant`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await fetch(urlZh, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) {
        return { ok: false, message: `Google Weather API 回應錯誤（HTTP ${res.status}），請確認金鑰權限與限制設定。` };
      }
      const d = await res.json();
      const temp = Math.round(Number(d.temperature?.degrees ?? 20));
      const feelsLike = Math.round(Number(d.feelsLikeTemperature?.degrees ?? temp));
      const rainProb = Math.round(Number(d.precipitation?.probability?.percent ?? 10));
      const windKmh = Math.round(Number(d.wind?.speed?.value ?? 12));
      const gustKmh = d.wind?.gust?.value !== undefined ? Math.round(Number(d.wind.gust.value)) : null;
      const humidity = d.relativeHumidity !== undefined ? Math.round(Number(d.relativeHumidity)) : null;
      const conditionZh = d.weatherCondition?.description?.text || '多雲';
      const rawType = d.weatherCondition?.type || 'CLOUDY';
      const conditionEn = rawType.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase());
      const scenario = rainProb >= 70 ? 'heavy_rain' : rainProb >= 30 ? 'light_rain' : 'sunny';

      return {
        ok: true,
        weather: {
          scenario,
          source: 'google',
          temp,
          feelsLike,
          rainProb,
          windKmh,
          gustKmh,
          humidity,
          weatherCode: mapGoogleTypeToCode(rawType, rainProb),
          conditionZh,
          conditionEn,
          updatedAt: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
        }
      };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, message: '無法連線至 Google Weather API（離線或瀏覽器 CORS/金鑰網域限制）。' };
    }
  }

  // ====== 1b. Google Places API (New) — Live ratings sync ======
  async function fetchSingleGoogleRating(place, apiKey) {
    const query = `Keelung ${place.name_en || place.name_zh}`;
    const res = await fetch(GOOGLE_PLACES_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': apiKey,
        'X-Goog-FieldMask': 'places.id,places.displayName,places.rating,places.userRatingCount'
      },
      body: JSON.stringify({ textQuery: query, maxResultCount: 1 })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const first = data.places && data.places[0];
    if (!first || typeof first.rating !== 'number') return null;
    return {
      rating: first.rating,
      count: first.userRatingCount || null,
      fetchedAt: new Date().toISOString()
    };
  }

  async function syncGoogleRatings(places, apiKey, onProgress) {
    const key = (apiKey || '').trim();
    if (!key) return { ok: false, message: 'No Google API key' };
    const cache = getCachedGoogleRatings();
    let updated = 0;
    for (let i = 0; i < places.length; i++) {
      const p = places[i];
      try {
        const info = await fetchSingleGoogleRating(p, key);
        if (info) {
          cache[p.place_id] = info;
          updated++;
        }
      } catch (e) {
        // Skip failed place gracefully
      }
      if (onProgress) onProgress(i + 1, places.length, updated);
    }
    saveCachedGoogleRatings(cache);
    return { ok: true, updated, ratings: cache };
  }

  // ====== 1c. Google Routes API — Real travel time between consecutive itinerary stops ======
  async function computeGoogleLeg(origin, dest, transport, apiKey) {
    const key = (apiKey || '').trim();
    if (!key || !origin || !dest) return null;
    const travelMode = transport === 'transit' ? 'WALK' : transport === 'scooter' ? 'TWO_WHEELER' : 'DRIVE';
    try {
      const res = await fetch(GOOGLE_ROUTES_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters'
        },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: origin.lat, longitude: origin.lng } } },
          destination: { location: { latLng: { latitude: dest.lat, longitude: dest.lng } } },
          travelMode
        })
      });
      if (!res.ok) return null;
      const data = await res.json();
      const rt = data.routes && data.routes[0];
      if (!rt) return null;
      const sec = parseInt(String(rt.duration || '0').replace('s', ''), 10);
      return {
        distanceKm: Number((rt.distanceMeters / 1000).toFixed(1)),
        durationMin: Math.max(1, Math.round(sec / 60)),
        mode: travelMode
      };
    } catch (e) {
      return null;
    }
  }

  // ====== 2. Taiwan CWA Open Data API (F-D0047-049) ======
  function parseCwaDistrict(loc) {
    const name = loc.LocationName || loc.locationName || '';
    const elements = loc.WeatherElement || loc.weatherElement || [];
    const findEl = (names) => elements.find((el) => names.includes(el.ElementName || el.elementName));
    const getVal = (el, keys) => {
      if (!el) return null;
      const times = el.Time || el.time || [];
      if (!times.length) return null;
      const evArr = times[0].ElementValue || times[0].elementValue || [];
      if (!evArr.length) return null;
      const ev = evArr[0];
      for (const k of keys) {
        if (ev[k] !== undefined && ev[k] !== '' && ev[k] !== '-') return ev[k];
      }
      if (ev.value !== undefined && ev.value !== '' && ev.value !== '-') return ev.value;
      return null;
    };

    const tempRaw = getVal(findEl(['溫度', 'T']), ['Temperature']);
    const popRaw = getVal(findEl(['3小時降雨機率', 'PoP', 'PoP6h', 'PoP12h']), ['ProbabilityOfPrecipitation']);
    const wxRaw = getVal(findEl(['天氣現象', 'Wx']), ['Weather']);
    const wsRaw = getVal(findEl(['風速', 'WS']), ['WindSpeed']);

    const temp = tempRaw !== null ? Math.round(Number(tempRaw)) : 20;
    const rainProb = popRaw !== null ? Math.round(Number(popRaw)) : 20;
    const windMs = wsRaw !== null ? Number(String(wsRaw).replace(/[^\d.]/g, '')) : 3;
    const windKmh = Number.isFinite(windMs) ? Math.round(windMs * 3.6) : 11;
    const conditionZh = wxRaw || (rainProb >= 70 ? '大雨' : rainProb >= 30 ? '短暫陣雨' : '多雲');
    const scenario = rainProb >= 70 ? 'heavy_rain' : rainProb >= 30 ? 'light_rain' : 'sunny';

    return {
      district: name,
      scenario,
      source: 'cwa',
      temp,
      rainProb,
      windKmh,
      weatherCode: mapCwaWxToCode(conditionZh, rainProb),
      conditionZh,
      conditionEn: mapCwaWxToEn(conditionZh),
      updatedAt: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
    };
  }

  async function fetchCwaKeelungWeather(apiKey) {
    const key = (apiKey || '').trim();
    if (!key) return { ok: false, message: '尚未輸入氣象署 API 授權金鑰（Authorization）。' };

    const url = `${CWA_ENDPOINT}?Authorization=${encodeURIComponent(key)}&format=JSON&LocationName=${encodeURIComponent('仁愛區,中正區')}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (res.status === 401 || res.status === 403) {
        return { ok: false, message: '金鑰無效或尚未授權（HTTP 401/403），請確認 opendata.cwa.gov.tw 的 Authorization 金鑰。' };
      }
      if (!res.ok) return { ok: false, message: `氣象署 API 回應錯誤（HTTP ${res.status}）。` };
      const data = await res.json();
      const locGroups = (data.records && (data.records.Locations || data.records.locations)) || [];
      const locs = (locGroups[0] && (locGroups[0].Location || locGroups[0].location)) || [];
      if (!locs.length) return { ok: false, message: 'API 已回應，但未解析到基隆仁愛區／中正區預報欄位。' };

      const byDistrict = {};
      locs.forEach((loc) => {
        const parsed = parseCwaDistrict(loc);
        if (parsed.district) byDistrict[parsed.district] = parsed;
      });

      const primary = byDistrict['仁愛區'] || byDistrict['中正區'] || parseCwaDistrict(locs[0]);
      return { ok: true, weather: { ...primary, districts: byDistrict } };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, message: '無法連線至中央氣象署 API（離線、逾時或 CORS 限制）。' };
    }
  }

  // ====== Unified Live Weather Loader (Google -> CWA -> Open-Meteo -> Fallback) ======
  async function fetchLiveKeelungWeather() {
    const googleKey = getSavedGoogleKey();
    if (googleKey) {
      const gRes = await fetchGoogleKeelungWeather(googleKey);
      if (gRes.ok) return gRes.weather;
    }

    const cwaKey = getSavedCwaKey();
    if (cwaKey) {
      const cwaRes = await fetchCwaKeelungWeather(cwaKey);
      if (cwaRes.ok) return cwaRes.weather;
    }

    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${KEELUNG_LAT}&longitude=${KEELUNG_LNG}` +
      `&current=temperature_2m,precipitation,weather_code,wind_speed_10m` +
      `&hourly=precipitation_probability&forecast_hours=3&timezone=Asia%2FTaipei`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);

    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const cur = data.current || {};
      const probs = (data.hourly && data.hourly.precipitation_probability) || [];
      const rainProb = probs.length ? Math.max(...probs.slice(0, 3)) : (cur.precipitation > 0 ? 75 : 20);
      const code = Number(cur.weather_code ?? 3);
      const desc = describeWmoCode(code);
      const scenario = rainProb >= 70 ? 'heavy_rain' : rainProb >= 30 ? 'light_rain' : 'sunny';

      return {
        scenario,
        source: 'live',
        temp: Math.round(Number(cur.temperature_2m ?? 21)),
        rainProb: Math.round(rainProb),
        windKmh: Math.round(Number(cur.wind_speed_10m ?? 12)),
        weatherCode: code,
        conditionZh: desc.zh,
        conditionEn: desc.en,
        updatedAt: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
      };
    } catch (err) {
      clearTimeout(timer);
      return {
        ...SIM_SCENARIOS.light_rain,
        source: 'fallback',
        updatedAt: new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' })
      };
    }
  }

  window.KEELUNG_WEATHER = {
    CWA_ENDPOINT,
    GOOGLE_WEATHER_ENDPOINT,
    SIM_SCENARIOS,
    getSavedCwaKey,
    saveCwaKey,
    getSavedGoogleKey,
    saveGoogleKey,
    getCachedGoogleRatings,
    fetchGoogleKeelungWeather,
    syncGoogleRatings,
    computeGoogleLeg,
    fetchCwaKeelungWeather,
    fetchLiveKeelungWeather
  };
})();
