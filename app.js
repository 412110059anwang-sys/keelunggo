// KeelungGo・雨都智行 — Main React 18 Application (Zero-Build, file:// & HTTP Compatible)
(function () {
  const { useState, useEffect, useMemo, useRef, useCallback } = React;
  const h = React.createElement;

  const {
    DAYS,
    ZONE_META,
    CATEGORY_META,
    INDOOR_META,
    PARKING_INFO,
    BUS_ROUTES_INFO,
    PLACES,
    PRESETS
  } = window.KEELUNG_DATA;

  const {
    getPlace,
    isClosedOnDay,
    evaluatePlace,
    buildAdaptedPreset,
    formatItineraryText,
    I18N
  } = window.KEELUNG_ONTOLOGY;

  const {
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
  } = window.KEELUNG_WEATHER;

  const {
    answerQuestion,
    getGeminiConfig,
    saveGeminiConfig,
    clearGeminiConfig,
    testGeminiConnection,
    askGeminiStreaming
  } = window.KEELUNG_CHAT;

  const STORAGE_KEY = 'keelunggo_state_v1';

  function loadSavedState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function zoneClass(zoneId) {
    if (zoneId === 'A_市區步行圈') return 'zone-a';
    if (zoneId === 'MID_中繼') return 'zone-m';
    return 'zone-b';
  }

  function zoneColor(zoneId) {
    return (ZONE_META[zoneId] && ZONE_META[zoneId].color) || '#0b63ce';
  }

  function formatName(place, lang) {
    return lang === 'zh' ? place.name_zh : place.name_en;
  }

  function formatSubName(place, lang) {
    return lang === 'zh' ? place.name_en : place.name_zh;
  }

  function weatherEmoji(code, rainProb) {
    if (rainProb >= 70 || (code >= 64 && code <= 99)) return '⛈️';
    if (rainProb >= 30 || (code >= 51 && code <= 63) || (code >= 80 && code <= 82)) return '🌧️';
    if (code === 0) return '☀️';
    if (code <= 2) return '⛅';
    return '☁️';
  }

  // Minimal inline SVG icons
  function LogoMark() {
    return h(
      'div',
      { className: 'brand-mark', 'aria-hidden': 'true' },
      h(
        'svg',
        { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: '#fff', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round' },
        h('path', { d: 'M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z' }),
        h('path', { d: 'M8 14.5c1.5 1.2 6.5 1.2 8 0' })
      )
    );
  }

  function SearchIcon() {
    return h(
      'svg',
      { className: 'search-icon', width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round' },
      h('circle', { cx: 11, cy: 11, r: 7 }),
      h('line', { x1: 20, y1: 20, x2: 16.5, y2: 16.5 })
    );
  }

  // Reliable tile basemaps (avoids tile.openstreetmap.org "Access blocked" on file://)
  const BASEMAPS = {
    nlsc: {
      id: 'nlsc',
      labelZh: '臺灣地圖',
      labelEn: 'Taiwan Map',
      url: 'https://wmts.nlsc.gov.tw/wmts/EMAP/default/GoogleMapsCompatible/{z}/{y}/{x}',
      options: { maxZoom: 19, attribution: '&copy; 內政部國土測繪中心 NLSC' }
    },
    carto: {
      id: 'carto',
      labelZh: '彩色簡圖',
      labelEn: 'Clean Color',
      url: 'https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png',
      options: { maxZoom: 19, subdomains: 'abcd', attribution: '&copy; OpenStreetMap &copy; CARTO' }
    },
    esri: {
      id: 'esri',
      labelZh: '街道詳圖',
      labelEn: 'Street Map',
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      options: { maxZoom: 18, attribution: '&copy; Esri World Street Map' }
    }
  };

  // ====== Reusable Leaflet Interactive Map Component ======
  function KeelungMap(props) {
    const {
      mode, // 'explore' | 'itinerary'
      places,
      itineraryDays,
      ctx,
      selectedId,
      onSelectPlace,
      onOpenDetail,
      t
    } = props;

    const mapNodeRef = useRef(null);
    const mapInstanceRef = useRef(null);
    const tileLayerRef = useRef(null);
    const layerGroupRef = useRef(null);
    const errorCountRef = useRef(0);
    const [basemapId, setBasemapId] = useState(() => (ctx.lang === 'zh' ? 'nlsc' : 'carto'));
    const [tileError, setTileError] = useState(false);

    useEffect(() => {
      if (!mapNodeRef.current || !window.L) return;
      if (mapInstanceRef.current) return;

      const map = L.map(mapNodeRef.current, {
        center: [25.136, 121.758],
        zoom: 13,
        scrollWheelZoom: true
      });

      layerGroupRef.current = L.layerGroup().addTo(map);
      mapInstanceRef.current = map;

      setTimeout(() => map.invalidateSize(), 150);

      return () => {
        map.remove();
        mapInstanceRef.current = null;
        tileLayerRef.current = null;
        layerGroupRef.current = null;
      };
    }, []);

    // Switch basemap cleanly with automatic fallback (never uses blocked tile.openstreetmap.org)
    useEffect(() => {
      const map = mapInstanceRef.current;
      if (!map || !window.L) return;

      if (tileLayerRef.current) {
        map.removeLayer(tileLayerRef.current);
        tileLayerRef.current = null;
      }

      const bm = BASEMAPS[basemapId] || BASEMAPS.carto;
      errorCountRef.current = 0;
      setTileError(false);

      const layer = L.tileLayer(bm.url, bm.options);
      layer.on('tileerror', () => {
        errorCountRef.current += 1;
        if (errorCountRef.current >= 4) {
          if (basemapId === 'nlsc') setBasemapId('carto');
          else if (basemapId === 'carto') setBasemapId('esri');
          else setTileError(true);
        }
      });
      layer.addTo(map);
      layer.bringToBack();
      tileLayerRef.current = layer;
    }, [basemapId]);

    // Keep map size synced on view/tab switch
    useEffect(() => {
      if (mapInstanceRef.current) {
        setTimeout(() => mapInstanceRef.current && mapInstanceRef.current.invalidateSize(), 120);
      }
    }, [mode]);

    // Draw markers, backup edges, and itinerary polylines
    useEffect(() => {
      const map = mapInstanceRef.current;
      const group = layerGroupRef.current;
      if (!map || !group || !window.L) return;

      group.clearLayers();

      if (mode === 'explore') {
        const selectedPlace = getPlace(selectedId);

        // Draw dashed backup edges for selected place (rain_backup_id + closed_alt_id)
        if (selectedPlace) {
          const ev = evaluatePlace(selectedPlace, ctx);
          if (ev.rainBackup) {
            L.polyline(
              [
                [selectedPlace.lat, selectedPlace.lng],
                [ev.rainBackup.lat, ev.rainBackup.lng]
              ],
              { color: '#336652', weight: 3.5, dashArray: '7, 6', opacity: 0.9 }
            ).addTo(group);
          }
          if (ev.closedAlt && (!ev.rainBackup || ev.closedAlt.place_id !== ev.rainBackup.place_id)) {
            L.polyline(
              [
                [selectedPlace.lat, selectedPlace.lng],
                [ev.closedAlt.lat, ev.closedAlt.lng]
              ],
              { color: '#b4692d', weight: 3, dashArray: '5, 6', opacity: 0.88 }
            ).addTo(group);
          }
        }

        places.forEach((p) => {
          const ev = evaluatePlace(p, ctx);
          const meta = ZONE_META[p.zone_cluster];
          const isSelected = p.place_id === selectedId;
          const bg = meta ? meta.color : '#0b63ce';
          const num = p.place_id.replace('KL_', '');
          const classes = [
            'kl-pin',
            ev.closed ? 'closed' : '',
            ev.customsAlert ? 'customs' : '',
            isSelected ? 'selected' : ''
          ].filter(Boolean).join(' ');

          const icon = L.divIcon({
            className: '',
            html: `<div class="${classes}" style="background:${ev.customsAlert ? '#dc2626' : bg}">${ev.customsAlert ? '!' : num}</div>`,
            iconSize: [28, 28],
            iconAnchor: [14, 14]
          });

          const marker = L.marker([p.lat, p.lng], { icon, zIndexOffset: isSelected ? 500 : ev.customsAlert ? 300 : 0 });
          const popupHtml = `
            <div style="min-width:190px;font-family:'Plus Jakarta Sans','Noto Sans TC',sans-serif;line-height:1.4">
              <div style="font-weight:800;font-size:13px;color:#0f2233">${formatName(p, ctx.lang)}</div>
              <div style="font-size:11px;color:#64748b;margin-bottom:4px">${p.place_id} · ${ctx.lang === 'zh' ? meta.labelZh : meta.labelEn}</div>
              <div style="font-size:11px;margin-bottom:6px">
                ${ev.closed ? `<span style="color:#b91c1c;font-weight:700">● ${t.closedToday}</span>` : `<span style="color:#047857;font-weight:700">● ${t.openNow}</span>`}
                · ${ctx.lang === 'zh' ? INDOOR_META[p.indoor_type].zh : INDOOR_META[p.indoor_type].en}
              </div>
              ${ev.customsAlert ? `<div style="font-size:11px;color:#991b1b;background:#fef2f2;padding:3px 6px;border-radius:6px;margin-bottom:6px;font-weight:700">⚠️ ${t.customsDanger}</div>` : ''}
              <button data-detail-id="${p.place_id}" style="background:#0d2436;color:#fff;border:none;border-radius:6px;padding:4px 9px;font-size:11px;font-weight:700;cursor:pointer">${t.viewDetails}</button>
            </div>
          `;
          marker.bindPopup(popupHtml);
          marker.on('click', () => onSelectPlace(p.place_id));
          marker.on('popupopen', (e) => {
            const btn = e.popup.getElement().querySelector('[data-detail-id]');
            if (btn) btn.onclick = () => onOpenDetail(p.place_id);
          });
          marker.addTo(group);
        });
      } else {
        // Itinerary route mode with numbered markers and day polylines
        const dayColors = ['#7A4E33', '#B85636', '#5B6D52'];
        const boundsPts = [];

        itineraryDays.forEach((day, dIdx) => {
          const lineCoords = [];
          day.ids.forEach((id, sIdx) => {
            const p = getPlace(id);
            if (!p) return;
            const ev = evaluatePlace(p, ctx);
            lineCoords.push([p.lat, p.lng]);
            boundsPts.push([p.lat, p.lng]);

            const pinColor = ev.customsAlert ? '#dc2626' : dayColors[dIdx % dayColors.length];
            const label = itineraryDays.length > 1 ? `D${dIdx + 1}-${sIdx + 1}` : `${sIdx + 1}`;
            const classes = ['kl-pin', 'seq', ev.closed ? 'closed' : '', ev.customsAlert ? 'customs' : ''].filter(Boolean).join(' ');

            const icon = L.divIcon({
              className: '',
              html: `<div class="${classes}" style="background:${pinColor};min-width:${label.length > 2 ? 36 : 28}px;padding:0 5px;border-radius:999px">${label}</div>`,
              iconSize: [label.length > 2 ? 38 : 28, 28],
              iconAnchor: [label.length > 2 ? 19 : 14, 14]
            });

            const m = L.marker([p.lat, p.lng], { icon });
            m.bindPopup(
              `<div style="font-family:'Plus Jakarta Sans','Noto Sans TC',sans-serif;font-size:12px">
                <strong>${label}. ${formatName(p, ctx.lang)}</strong><br/>
                <span style="color:#64748b">${ctx.lang === 'zh' ? p.opening_hours_zh : p.opening_hours_en}</span>
              </div>`
            );
            m.on('click', () => onOpenDetail && onOpenDetail(p.place_id));
            m.addTo(group);
          });

          if (lineCoords.length > 1) {
            L.polyline(lineCoords, {
              color: dayColors[dIdx % dayColors.length],
              weight: 3.5,
              opacity: 0.78
            }).addTo(group);
          }
        });

        if (boundsPts.length >= 2) {
          map.fitBounds(boundsPts, { padding: [36, 36], maxZoom: 15 });
        } else if (boundsPts.length === 1) {
          map.setView(boundsPts[0], 15);
        }
      }
    }, [mode, places, itineraryDays, ctx, selectedId]);

    const fitPreset = (target) => {
      const map = mapInstanceRef.current;
      if (!map || !window.L) return;
      let pts = PLACES;
      if (target === 'A') pts = PLACES.filter((p) => p.zone_cluster === 'A_市區步行圈');
      if (target === 'B') pts = PLACES.filter((p) => p.zone_cluster !== 'A_市區步行圈');
      const coords = pts.map((p) => [p.lat, p.lng]);
      if (coords.length) {
        map.fitBounds(coords, { padding: [28, 28], maxZoom: 16 });
      }
    };

    return h(
      'div',
      { className: 'map-panel' },
      h(
        'div',
        { className: 'map-toolbar' },
        h(
          'div',
          { className: 'map-title' },
          mode === 'explore'
            ? (ctx.lang === 'zh' ? `🗺️ 基隆 ${PLACES.length} 據點互動地圖` : `🗺️ Keelung ${PLACES.length}-Spot Map`)
            : (ctx.lang === 'zh' ? '🧭 行程動線預覽' : '🧭 Route Preview')
        ),
        h(
          'div',
          { className: 'map-zoom-btns', style: { flexWrap: 'wrap' } },
          Object.values(BASEMAPS).map((bm) =>
            h(
              'button',
              {
                key: bm.id,
                className: `btn btn-sm ${basemapId === bm.id ? 'btn-primary' : ''}`,
                onClick: () => setBasemapId(bm.id)
              },
              ctx.lang === 'zh' ? bm.labelZh : bm.labelEn
            )
          ),
          h('span', { style: { width: 1, height: 18, background: 'var(--border)', margin: '0 2px', alignSelf: 'center' } }),
          h('button', { className: 'btn btn-sm', onClick: () => fitPreset('ALL') }, t.mapFitAll),
          h('button', { className: 'btn btn-sm', onClick: () => fitPreset('A') }, t.mapFitA),
          h('button', { className: 'btn btn-sm', onClick: () => fitPreset('B') }, t.mapFitB)
        )
      ),
      h('div', {
        ref: mapNodeRef,
        className: 'leaflet-host' + (mode === 'itinerary' ? ' itinerary-map' : '')
      }),
      h(
        'div',
        { className: 'map-legend' },
        h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#7A4E33' } }), t.mapLegendA),
        h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#5B6D52' } }), t.mapLegendM),
        h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#B85636' } }), t.mapLegendB),
        h('span', { className: 'legend-item' }, h('span', { className: 'legend-dot', style: { background: '#9c8f83', border: '1.5px dashed #2a1e17' } }), t.mapLegendClosed),
        mode === 'explore' && h('span', { className: 'legend-item' }, h('span', { className: 'legend-line' }), t.mapLegendRain),
        mode === 'explore' && h('span', { className: 'legend-item' }, h('span', { className: 'legend-line alt' }), t.mapLegendAlt)
      ),
      (tileError || !window.L) && h('div', { className: 'map-offline-note' }, t.offlineMapNote)
    );
  }

  // ====== Place Card Component ======
  function PlaceCard(props) {
    const {
      place,
      ev,
      ctx,
      t,
      isSelected,
      isInTrip,
      googleRatingInfo,
      onSelect,
      onOpenDetail,
      onToggleTrip,
      onSwapToPlace
    } = props;

    const displayRate = googleRatingInfo && typeof googleRatingInfo.rating === 'number'
      ? googleRatingInfo.rating
      : place.google_rate;
    const isLiveRate = !!(googleRatingInfo && typeof googleRatingInfo.rating === 'number');

    const isZh = ctx.lang === 'zh';
    const zone = ZONE_META[place.zone_cluster];
    const indoor = INDOOR_META[place.indoor_type];
    const cat = CATEGORY_META[place.category];

    // Pick concise parking/bus readout
    const parkingMeta = PARKING_INFO[place.parking_node];
    const busSummary = isZh ? place.bus_routes_zh : place.bus_routes_en;
    const firstBus = place.bus_codes && place.bus_codes.length ? BUS_ROUTES_INFO[place.bus_codes[0]] : null;

    return h(
      'article',
      {
        className: [
          'place-card',
          isSelected ? 'selected' : '',
          ev.closed ? 'is-closed' : '',
          ev.customsAlert ? 'is-customs' : ''
        ].filter(Boolean).join(' '),
        style: { '--card-accent': zoneColor(place.zone_cluster) },
        onClick: () => onSelect(place.place_id)
      },
      h(
        'div',
        { className: 'card-top' },
        h(
          'div',
          { className: 'card-badges' },
          h('span', { className: `tag ${zoneClass(place.zone_cluster)}` }, isZh ? `${zone.code} 區` : `Zone ${zone.code}`),
          h('span', { className: `tag ${indoor.badgeClass}` }, isZh ? indoor.zh : indoor.en),
          ev.closed
            ? h('span', { className: 'tag closed' }, t.closedToday)
            : ev.partialClosed
              ? h('span', { className: 'tag partial' }, t.partialClosed)
              : h('span', { className: 'tag open' }, t.openNow),
          ev.customsAlert && h('span', { className: 'tag customs-warn' }, `⚠️ ${t.customsDanger}`),
          place.place_id === 'KL_19' && ctx.travelerMode === 'Foreign_FIT' && h('span', { className: 'tag customs-safe' }, `✓ ${t.customsSafe}`),
          ev.profileRule && !ev.customsAlert && h('span', { className: 'tag suit' }, isZh ? ev.profileRule.level : ev.profileRule.level_en)
        )
      ),
      h(
        'button',
        {
          className: 'card-title-btn',
          onClick: (e) => {
            e.stopPropagation();
            onOpenDetail(place.place_id);
          }
        },
        h('div', { className: 'card-name' }, formatName(place, ctx.lang)),
        h('div', { className: 'card-subname' }, `${place.place_id} · ${formatSubName(place, ctx.lang)}`)
      ),
      h(
        'div',
        { className: 'card-meta-row' },
        h('span', { className: 'rating-pill' }, `★ ${displayRate.toFixed(1)}${isLiveRate && googleRatingInfo.count ? ` (${googleRatingInfo.count.toLocaleString()})` : ''}`),
        isLiveRate && h('span', { className: 'tag open' }, 'Google Live'),
        h('span', null, `${isZh ? cat.zh : cat.en} · ${isZh ? place.cost_level : place.cost_level_en}`),
        h('span', null, `⏱ ${place.stay_min}${isZh ? '分' : 'm'}`)
      ),
      h('p', { className: 'card-desc' }, isZh ? place.short_desc_zh : place.short_desc_en),

      // Key contextual callout (highest priority only to keep card crisp)
      ev.customsAlert
        ? h('div', { className: 'card-callout customs' }, isZh ? ev.profileRule.tip_zh : ev.profileRule.tip_en)
        : ev.scooterHazard
          ? h('div', { className: 'card-callout scooter' }, isZh ? `🛵 ${place.access_note_zh}` : `🛵 ${place.access_note_en}`)
          : ev.shouldSuggestRainSwap
            ? h('div', { className: 'card-callout rain' }, isZh ? `☔ 遇雨可切換室內備案：${ev.rainBackup.name_zh}` : `☔ Indoor rain backup: ${ev.rainBackup.name_en}`)
            : ev.modeNoteOnlyTaiwan
              ? h('div', { className: 'card-callout tip' }, `ℹ️ ${t.modeOnlyTaiwanTip}`)
              : h('div', { className: 'card-callout tip' }, isZh ? `💡 ${ev.profileRule.tip_zh}` : `💡 ${ev.profileRule.tip_en}`),

      // Dynamic Mobility Info according to transport selection
      h(
        'div',
        { className: 'card-mobility' },
        ctx.transport === 'transit' &&
          h(
            'div',
            { className: 'mob-line' },
            h('span', null, '🚌'),
            h('span', null, `${busSummary}${firstBus ? ` · ${t.busEtaSample.replace('{m}', firstBus.sampleEtaMin)}` : ''}`)
          ),
        ctx.transport === 'car' &&
          h(
            'div',
            { className: 'mob-line' },
            h('span', null, '🅿️'),
            h('span', null, `${isZh ? place.parking_node : (parkingMeta?.en || place.parking_node)}${parkingMeta ? ` · ${t.parkingSpacesSample.replace('{n}', parkingMeta.sampleSpaces)}` : ''}`)
          ),
        ctx.transport === 'scooter' &&
          h(
            'div',
            { className: 'mob-line' },
            h('span', null, place.scooter_rain_risk === '高' ? '⚠️' : '🛵'),
            h('span', null, isZh ? `雨天騎乘風險：${place.scooter_rain_risk}（${place.narrow_alley ? '巷弄好停' : '建議留意停放區'}）` : `Rain scooter risk: ${place.scooter_rain_risk === '高' ? 'HIGH' : place.scooter_rain_risk === '中' ? 'MED' : 'LOW'}`)
          ),
        h(
          'div',
          { className: 'mob-line' },
          h('span', null, '♿'),
          h('span', null, isZh ? place.elevator_friendly : place.elevator_friendly_en)
        )
      ),

      // Action buttons (non-forced per-spot backup swaps!)
      h(
        'div',
        { className: 'card-actions', onClick: (e) => e.stopPropagation() },
        h(
          'button',
          {
            className: `btn ${isInTrip ? 'btn-soft-ok' : 'btn-primary'}`,
            onClick: () => onToggleTrip(place.place_id)
          },
          isInTrip ? `✓ ${t.inItinerary}` : `+ ${t.addItinerary}`
        ),
        ev.customsAlert &&
          h(
            'button',
            {
              className: 'btn btn-soft-danger',
              onClick: () => onSwapToPlace(place.place_id, 'KL_19')
            },
            t.swapCustoms
          ),
        !ev.customsAlert && ev.closed && ev.closedAlt &&
          h(
            'button',
            {
              className: 'btn btn-soft-warn',
              onClick: () => onSwapToPlace(place.place_id, ev.closedAlt.place_id)
            },
            `${t.swapClosed} → ${isZh ? ev.closedAlt.name_zh : ev.closedAlt.name_en}`
          ),
        !ev.customsAlert && !ev.closed && ev.shouldSuggestRainSwap && ev.rainBackup &&
          h(
            'button',
            {
              className: 'btn btn-ocean btn-sm',
              onClick: () => onSwapToPlace(place.place_id, ev.rainBackup.place_id)
            },
            `☔ ${t.swapRain}`
          ),
        h(
          'button',
          {
            className: 'btn btn-sm',
            onClick: () => onOpenDetail(place.place_id)
          },
          t.viewDetails
        )
      )
    );
  }

  // ====== Place Detail & Ontology Reasoning Modal ======
  function PlaceModal({ place, ctx, t, isInTrip, googleRatingInfo, onClose, onToggleTrip, onOpenPlace }) {
    if (!place) return null;
    const isZh = ctx.lang === 'zh';
    const ev = evaluatePlace(place, ctx);
    const zone = ZONE_META[place.zone_cluster];
    const indoor = INDOOR_META[place.indoor_type];
    const parkingMeta = PARKING_INFO[place.parking_node];
    const gmapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place.name_zh + ' 基隆')}`;
    const displayRate = googleRatingInfo && typeof googleRatingInfo.rating === 'number'
      ? googleRatingInfo.rating
      : place.google_rate;
    const rateSourceLabel = googleRatingInfo && typeof googleRatingInfo.rating === 'number'
      ? `Google Live${googleRatingInfo.count ? ` · ${googleRatingInfo.count.toLocaleString()}` : ''}`
      : '';

    return h(
      'div',
      { className: 'modal-backdrop', onClick: onClose },
      h(
        'div',
        { className: 'modal-card', onClick: (e) => e.stopPropagation() },
        h(
          'div',
          { className: 'modal-head' },
          h(
            'div',
            null,
            h(
              'div',
              { className: 'card-badges', style: { marginBottom: 6 } },
              h('span', { className: `tag ${zoneClass(place.zone_cluster)}` }, isZh ? zone.labelZh : zone.labelEn),
              h('span', { className: `tag ${indoor.badgeClass}` }, isZh ? indoor.zh : indoor.en),
              ev.closed
                ? h('span', { className: 'tag closed' }, t.closedToday)
                : h('span', { className: 'tag open' }, t.openNow),
              ev.customsAlert && h('span', { className: 'tag customs-warn' }, `⚠️ ${t.customsDanger}`)
            ),
            h('h2', { style: { margin: 0, fontSize: '1.22rem', fontWeight: 800 } }, formatName(place, ctx.lang)),
            h('div', { style: { fontSize: '0.82rem', color: 'var(--text-muted)', marginTop: 2 } }, `${place.place_id} · ${formatSubName(place, ctx.lang)}`)
          ),
          h('button', { className: 'modal-close', onClick: onClose, 'aria-label': t.close }, '×')
        ),
        h(
          'div',
          { className: 'modal-body' },
          h('p', { style: { margin: 0, fontSize: '0.9rem', color: 'var(--text-secondary)' } }, isZh ? place.short_desc_zh : place.short_desc_en),

          // Ontology attributes grid
          h(
            'div',
            { className: 'detail-grid' },
            h('div', { className: 'detail-kv' }, h('div', { className: 'detail-k' }, isZh ? '營業時間' : 'Hours'), isZh ? place.opening_hours_zh : place.opening_hours_en),
            h('div', { className: 'detail-kv' }, h('div', { className: 'detail-k' }, isZh ? '地址' : 'Address'), isZh ? place.address_zh : place.address_en),
            h('div', { className: 'detail-kv' }, h('div', { className: 'detail-k' }, isZh ? `評分${rateSourceLabel ? `（${rateSourceLabel}）` : ''}／花費` : `Rating${rateSourceLabel ? ` (${rateSourceLabel})` : ''} / Cost`), `★ ${displayRate.toFixed(1)} · ${isZh ? place.cost_level : place.cost_level_en}`),
            h('div', { className: 'detail-kv' }, h('div', { className: 'detail-k' }, isZh ? '大眾運輸' : 'Transit'), isZh ? place.bus_routes_zh : place.bus_routes_en),
            h('div', { className: 'detail-kv' }, h('div', { className: 'detail-k' }, isZh ? '建議停車場' : 'Parking Node'), `${isZh ? place.parking_node : (parkingMeta?.en || place.parking_node)}${parkingMeta ? ` (${t.parkingSpacesSample.replace('{n}', parkingMeta.sampleSpaces)})` : ''}`),
            h('div', { className: 'detail-kv' }, h('div', { className: 'detail-k' }, isZh ? '無障礙／電梯' : 'Accessibility'), isZh ? place.elevator_friendly : place.elevator_friendly_en)
          ),

          // Transparent Ontology Reasoning list
          ev.reasons.length > 0 &&
            h(
              'div',
              null,
              h('h3', { style: { fontSize: '0.86rem', margin: '0 0 6px', fontWeight: 800 } }, `🧠 ${t.ontologyWhy}`),
              h(
                'div',
                { className: 'reason-list' },
                ev.reasons.map((r, i) => h('div', { key: i, className: `reason-item ${r.type}` }, isZh ? r.zh : r.en))
              )
            ),

          // Backup & Alt Graph Edges
          (ev.rainBackup || ev.closedAlt) &&
            h(
              'div',
              null,
              h('h3', { style: { fontSize: '0.86rem', margin: '0 0 6px', fontWeight: 800 } }, `🔗 ${t.backupLinks}`),
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: 8 } },
                ev.rainBackup &&
                  h(
                    'button',
                    { className: 'btn btn-ocean btn-sm', onClick: () => onOpenPlace(ev.rainBackup.place_id) },
                    `☔ ${t.rainBackupLabel}: ${formatName(ev.rainBackup, ctx.lang)}`
                  ),
                ev.closedAlt &&
                  h(
                    'button',
                    { className: 'btn btn-soft-warn btn-sm', onClick: () => onOpenPlace(ev.closedAlt.place_id) },
                    `📅 ${t.closedAltLabel}: ${formatName(ev.closedAlt, ctx.lang)}`
                  )
              )
            )
        ),
        h(
          'div',
          { className: 'modal-foot' },
          h('a', { className: 'btn', href: gmapsUrl, target: '_blank', rel: 'noopener noreferrer', style: { textDecoration: 'none' } }, `📍 ${t.openGmaps}`),
          h(
            'div',
            { style: { display: 'flex', gap: 8 } },
            h('button', { className: `btn ${isInTrip ? 'btn-soft-ok' : 'btn-primary'}`, onClick: () => onToggleTrip(place.place_id) }, isInTrip ? `✓ ${t.inItinerary}` : `+ ${t.addItinerary}`),
            h('button', { className: 'btn', onClick: onClose }, t.close)
          )
        )
      )
    );
  }

  // ====== Unified API Settings Modal (Google + Taiwan CWA + Gemini Enterprise KG) ======
  function CwaApiModal({ t, lang, onClose, onConnected, onCleared, onRatingsSynced, onGeminiUpdated }) {
    const [googleInput, setGoogleInput] = useState(() => getSavedGoogleKey());
    const [cwaInput, setCwaInput] = useState(() => getSavedCwaKey());
    const [gemCfg, setGemCfg] = useState(() => getGeminiConfig());
    const [gStatus, setGStatus] = useState(null);
    const [cStatus, setCStatus] = useState(null);
    const [gemStatus, setGemStatus] = useState(null);
    const [syncing, setSyncing] = useState(false);
    const [syncText, setSyncText] = useState('');
    const [testingG, setTestingG] = useState(false);
    const [testingC, setTestingC] = useState(false);
    const [testingGem, setTestingGem] = useState(false);

    const handleTestGemini = async () => {
      setTestingGem(true);
      setGemStatus(null);
      const res = await testGeminiConnection(gemCfg);
      setTestingGem(false);
      if (res.ok) {
        const saved = saveGeminiConfig({
          ...gemCfg,
          enabled: true,
          chatId: gemCfg.chatId || res.pickedChatId || ''
        });
        setGemCfg(saved);
        setGemStatus({ ok: true, msg: res.message });
        if (onGeminiUpdated) onGeminiUpdated(saved);
      } else {
        setGemStatus({ ok: false, msg: res.message });
      }
    };

    const handleToggleGemini = (checked) => {
      const next = saveGeminiConfig({ ...gemCfg, enabled: checked });
      setGemCfg(next);
      if (onGeminiUpdated) onGeminiUpdated(next);
    };

    const handleClearGemini = () => {
      clearGeminiConfig();
      const empty = { enabled: false, baseUrl: '', projectId: '', token: '', chatId: '' };
      setGemCfg(empty);
      setGemStatus({ ok: true, msg: lang === 'zh' ? '已清除 Gemini Enterprise 設定，改回本地零幻覺引擎。' : 'Cleared Gemini Enterprise settings; using local ontology engine.' });
      if (onGeminiUpdated) onGeminiUpdated(empty);
    };

    const handleTestGoogle = async () => {
      const cleaned = googleInput.trim();
      if (!cleaned) {
        setGStatus({ ok: false, msg: lang === 'zh' ? '請先貼上 Google API 金鑰。' : 'Please paste your Google API key first.' });
        return;
      }
      setTestingG(true);
      setGStatus(null);
      const res = await fetchGoogleKeelungWeather(cleaned);
      setTestingG(false);
      if (res.ok) {
        saveGoogleKey(cleaned);
        setGStatus({ ok: true, msg: `${t.googleConnected} (${res.weather.temp}°C · ${res.weather.conditionZh} · 降雨 ${res.weather.rainProb}%)` });
        onConnected(res.weather);
      } else {
        setGStatus({ ok: false, msg: res.message });
      }
    };

    const handleSyncRatings = async () => {
      const key = googleInput.trim() || getSavedGoogleKey();
      if (!key) {
        setGStatus({ ok: false, msg: lang === 'zh' ? '請先輸入 Google API 金鑰。' : 'Enter a Google API key first.' });
        return;
      }
      setSyncing(true);
      setSyncText(lang === 'zh' ? `正在同步 0 / ${PLACES.length} ...` : `Syncing 0 / ${PLACES.length} ...`);
      const res = await syncGoogleRatings(PLACES, key, (done, total, okCount) => {
        setSyncText(lang === 'zh' ? `同步中 ${done} / ${total}（成功 ${okCount}）` : `Syncing ${done}/${total} (${okCount} ok)`);
      });
      setSyncing(false);
      if (res.ok) {
        saveGoogleKey(key);
        setGStatus({ ok: true, msg: lang === 'zh' ? `已更新 ${res.updated} 處真實 Google 評分！` : `Updated ${res.updated} real Google ratings!` });
        onRatingsSynced(res.ratings);
      } else {
        setGStatus({ ok: false, msg: res.message });
      }
    };

    const handleClearGoogle = () => {
      saveGoogleKey('');
      setGoogleInput('');
      setGStatus({ ok: true, msg: lang === 'zh' ? '已清除 Google 金鑰。' : 'Google key cleared.' });
      onCleared();
    };

    const handleTestCwa = async () => {
      const cleaned = cwaInput.trim();
      if (!cleaned) {
        setCStatus({ ok: false, msg: lang === 'zh' ? '請先貼上氣象署 Authorization 金鑰。' : 'Please paste your CWA Authorization key first.' });
        return;
      }
      setTestingC(true);
      setCStatus(null);
      const res = await fetchCwaKeelungWeather(cleaned);
      setTestingC(false);
      if (res.ok) {
        saveCwaKey(cleaned);
        setCStatus({ ok: true, msg: t.cwaConnected });
        onConnected(res.weather);
      } else {
        setCStatus({ ok: false, msg: res.message });
      }
    };

    const handleClearCwa = () => {
      saveCwaKey('');
      setCwaInput('');
      setCStatus({ ok: true, msg: lang === 'zh' ? '已清除氣象署金鑰。' : 'CWA key cleared.' });
      onCleared();
    };

    return h(
      'div',
      { className: 'modal-backdrop', onClick: onClose },
      h(
        'div',
        { className: 'modal-card', style: { maxWidth: 590 }, onClick: (e) => e.stopPropagation() },
        h(
          'div',
          { className: 'modal-head' },
          h(
            'div',
            null,
            h('h2', { style: { margin: 0, fontSize: '1.1rem', fontWeight: 800 } }, `🔑 ${t.cwaModalTitle}`),
            h('div', { style: { fontSize: '0.73rem', color: 'var(--text-muted)', marginTop: 3 } }, lang === 'zh' ? '所有金鑰僅儲存於您的瀏覽器 localStorage' : 'Keys stay strictly in browser localStorage')
          ),
          h('button', { className: 'modal-close', onClick: onClose, 'aria-label': t.close }, '×')
        ),
        h(
          'div',
          { className: 'modal-body' },
          h('p', { style: { margin: 0, fontSize: '0.82rem', color: 'var(--text-secondary)', lineHeight: 1.5 } }, t.cwaModalDesc),

          // Google API Section
          h(
            'div',
            { style: { border: '1px solid var(--border)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--surface-muted)' } },
            h('div', { style: { fontWeight: 800, fontSize: '0.86rem', color: 'var(--navy-900)' } }, '1. Google API（Weather + Places + Routes）'),
            h('div', { style: { fontSize: '0.72rem', color: 'var(--text-muted)', wordBreak: 'break-all' } }, GOOGLE_WEATHER_ENDPOINT),
            h('input', {
              type: 'password',
              value: googleInput,
              onChange: (e) => setGoogleInput(e.target.value),
              placeholder: t.googleKeyPlaceholder,
              style: { width: '100%', padding: '8px 11px', borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: '0.84rem', fontFamily: 'monospace', background: '#fff' }
            }),
            h(
              'div',
              { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
              h('button', { className: 'btn btn-ocean btn-sm', onClick: handleTestGoogle, disabled: testingG }, testingG ? '...' : t.googleTestBtn),
              h('button', { className: 'btn btn-primary btn-sm', onClick: handleSyncRatings, disabled: syncing }, syncing ? syncText : `★ ${t.googleSyncRatingsBtn}`),
              h('button', { className: 'btn btn-sm', onClick: handleClearGoogle }, t.googleClearBtn)
            ),
            gStatus && h('div', { className: `reason-item ${gStatus.ok ? 'safe' : 'danger'}` }, gStatus.msg)
          ),

          // Taiwan CWA API Section
          h(
            'div',
            { style: { border: '1px solid var(--border)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--surface-muted)' } },
            h('div', { style: { fontWeight: 800, fontSize: '0.86rem', color: 'var(--navy-900)' } }, '2. 中央氣象署 Open Data（F-D0047-049）'),
            h('div', { style: { fontSize: '0.72rem', color: 'var(--text-muted)', wordBreak: 'break-all' } }, CWA_ENDPOINT),
            h('input', {
              type: 'password',
              value: cwaInput,
              onChange: (e) => setCwaInput(e.target.value),
              placeholder: t.cwaKeyPlaceholder,
              style: { width: '100%', padding: '8px 11px', borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: '0.84rem', fontFamily: 'monospace', background: '#fff' }
            }),
            h(
              'div',
              { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
              h('button', { className: 'btn btn-ocean btn-sm', onClick: handleTestCwa, disabled: testingC }, testingC ? '...' : t.cwaTestBtn),
              h('button', { className: 'btn btn-sm', onClick: handleClearCwa }, t.cwaClearBtn),
              h('a', { href: 'https://opendata.cwa.gov.tw/userLogin', target: '_blank', rel: 'noopener noreferrer', style: { color: 'var(--ocean-700)', fontWeight: 700, fontSize: '0.75rem', marginLeft: 4 } }, `↗ ${t.cwaGetKeyLink}`)
            ),
            cStatus && h('div', { className: `reason-item ${cStatus.ok ? 'safe' : 'danger'}` }, cStatus.msg)
          ),

          // Gemini Enterprise Knowledge Graph Assistant Section (Optional SSE Streaming)
          h(
            'div',
            { style: { border: '1px solid var(--border)', borderRadius: 12, padding: 12, display: 'flex', flexDirection: 'column', gap: 8, background: 'var(--surface-muted)' } },
            h(
              'div',
              { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' } },
              h('div', { style: { fontWeight: 800, fontSize: '0.86rem', color: 'var(--espresso-900)' } }, '3. Gemini Enterprise 知識圖譜助理（旅遊小天才 SSE 串流）'),
              h(
                'label',
                { style: { display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer' } },
                h('input', {
                  type: 'checkbox',
                  checked: !!gemCfg.enabled,
                  onChange: (e) => handleToggleGemini(e.target.checked),
                  style: { accentColor: 'var(--caramel-600)' }
                }),
                lang === 'zh' ? '啟用串流連線' : 'Enable Streaming'
              )
            ),
            h('div', { style: { fontSize: '0.72rem', color: 'var(--text-muted)', lineHeight: 1.4 } }, lang === 'zh' ? '僅存於您的瀏覽器 localStorage（絕不寫進 GitHub）。若連線失敗或未設定，會自動退回本地零幻覺引擎。' : 'Stored strictly in browser localStorage. Automatically falls back to the local ontology engine if unreachable.'),
            h('input', {
              type: 'text',
              value: gemCfg.baseUrl,
              onChange: (e) => setGemCfg({ ...gemCfg, baseUrl: e.target.value }),
              placeholder: 'API Base URL（例：https://.../api/v1）',
              style: { width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: '0.81rem', fontFamily: 'monospace', background: '#fff' }
            }),
            h(
              'div',
              { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 } },
              h('input', {
                type: 'text',
                value: gemCfg.projectId,
                onChange: (e) => setGemCfg({ ...gemCfg, projectId: e.target.value }),
                placeholder: 'PROJECT_ID',
                style: { width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: '0.81rem', fontFamily: 'monospace', background: '#fff' }
              }),
              h('input', {
                type: 'text',
                value: gemCfg.chatId,
                onChange: (e) => setGemCfg({ ...gemCfg, chatId: e.target.value }),
                placeholder: 'CHAT_ID（可留空自動抓）',
                style: { width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: '0.81rem', fontFamily: 'monospace', background: '#fff' }
              })
            ),
            h('input', {
              type: 'password',
              value: gemCfg.token,
              onChange: (e) => setGemCfg({ ...gemCfg, token: e.target.value }),
              placeholder: 'PROJECT_TOKEN（JWT Bearer Token）',
              style: { width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border-strong)', fontSize: '0.81rem', fontFamily: 'monospace', background: '#fff' }
            }),
            h(
              'div',
              { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
              h('button', { className: 'btn btn-ocean btn-sm', onClick: handleTestGemini, disabled: testingGem }, testingGem ? '...' : (lang === 'zh' ? '測試並儲存串流設定' : 'Test & Save')),
              h('button', { className: 'btn btn-sm', onClick: handleClearGemini }, lang === 'zh' ? '清除設定' : 'Clear')
            ),
            gemStatus && h('div', { className: `reason-item ${gemStatus.ok ? 'safe' : 'danger'}` }, gemStatus.msg)
          )
        ),
        h(
          'div',
          { className: 'modal-foot', style: { justifyContent: 'flex-end' } },
          h('button', { className: 'btn', onClick: onClose }, t.close)
        )
      )
    );
  }

  // ====== AI Chatbox: 旅遊小天才 (Local Ontology + Optional Gemini Enterprise SSE Streaming) ======
  function TravelGeniusChat({ ctx, itineraryDays, isOpen, onToggle, onAction, geminiCfg, onOpenApiSettings }) {
    const isZh = ctx.lang === 'zh';
    const isGeminiActive = !!(geminiCfg && geminiCfg.enabled && geminiCfg.baseUrl && geminiCfg.projectId && geminiCfg.token);
    const [input, setInput] = useState('');
    const [sending, setSending] = useState(false);
    const [messages, setMessages] = useState(() => [
      {
        role: 'bot',
        text: isZh
          ? `嗨！我是「旅遊小天才」☕\n我熟悉基隆這 ${PLACES.length} 個據點、雨備替代、週一公休與海關檢疫規則，不會瞎猜！想問什麼都可以直接打字或點下方快捷題～`
          : `Hi! I am your Travel Genius ☕\nI know all ${PLACES.length} Keelung spots, rain backups, Monday closures & customs rules with zero hallucinations. Ask anything or tap a quick prompt below!`,
        actions: []
      }
    ]);
    const listEndRef = useRef(null);

    useEffect(() => {
      if (isOpen && listEndRef.current) {
        listEndRef.current.scrollIntoView({ behavior: 'smooth' });
      }
    }, [messages, isOpen]);

    const sendText = async (raw) => {
      const q = (raw !== undefined ? raw : input).trim();
      if (!q || sending) return;
      if (raw === undefined) setInput('');

      // If Gemini Enterprise SSE streaming is enabled & configured, stream live answer with local fallback
      if (isGeminiActive) {
        const placeholderId = Date.now();
        setSending(true);
        setMessages((prev) => [
          ...prev,
          { role: 'user', text: q },
          { role: 'bot', id: placeholderId, text: isZh ? '⏳ 正在連線 Gemini Enterprise 知識圖譜並串流回覆…' : '⏳ Querying Gemini Enterprise Knowledge Graph…', actions: [] }
        ]);
        try {
          const finalText = await askGeminiStreaming(q, geminiCfg, (partial) => {
            setMessages((prev) =>
              prev.map((m) => (m.id === placeholderId ? { ...m, text: partial } : m))
            );
          });
          setMessages((prev) =>
            prev.map((m) => (m.id === placeholderId ? { ...m, text: finalText } : m))
          );
        } catch (err) {
          const fallback = answerQuestion(q, ctx, itineraryDays);
          const note = isZh
            ? `（Gemini Enterprise 暫時無法連線：${err.message}，已自動切換本地零幻覺引擎回答）\n\n`
            : `(Gemini Enterprise unavailable: ${err.message}; fell back to local ontology engine)\n\n`;
          setMessages((prev) =>
            prev.map((m) => (m.id === placeholderId ? { ...m, text: note + fallback.text, actions: fallback.actions || [] } : m))
          );
        } finally {
          setSending(false);
        }
        return;
      }

      const reply = answerQuestion(q, ctx, itineraryDays);
      setMessages((prev) => [
        ...prev,
        { role: 'user', text: q },
        { role: 'bot', text: reply.text, actions: reply.actions || [] }
      ]);
    };

    const quickPrompts = isZh
      ? ['下雨要去哪裡躲雨？', '大王肉鬆可以帶上飛機嗎？', '週一哪些有開？', '怎麼去正濱漁港？', '幫我健檢我的行程', '推薦郵輪 6 小時行程']
      : ['Rainy-day spots?', 'Can I bring pork floss?', 'Open on Monday?', 'Bus to Zhengbin?', 'Check my itinerary', 'Cruise 6–8h plan'];

    if (!isOpen) {
      return h(
        'button',
        {
          className: 'chat-fab',
          onClick: onToggle,
          'aria-label': isZh ? '開啟旅遊小天才' : 'Open Travel Genius'
        },
        h('span', { style: { fontSize: '1.15rem' } }, '☕'),
        h('span', null, isZh ? '旅遊小天才' : 'Travel Genius')
      );
    }

    return h(
      'aside',
      { className: 'chat-panel', 'aria-label': isZh ? '旅遊小天才 AI 助手' : 'Travel Genius AI Assistant' },
      h(
        'div',
        { className: 'chat-header' },
        h(
          'div',
          { className: 'chat-header-left' },
          h('div', { className: 'chat-avatar' }, '☕'),
          h(
            'div',
            null,
            h('div', { className: 'chat-title' }, isZh ? '旅遊小天才' : 'Travel Genius'),
            h('div', { className: 'chat-subtitle' }, isGeminiActive ? (isZh ? '🟢 Gemini Enterprise 串流模式' : '🟢 Gemini Enterprise Streaming') : (isZh ? 'KeelungGo Ontology 本地零幻覺引擎' : 'Local Ontology Guide'))
          )
        ),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 6 } },
          h('button', { className: 'chat-close-btn', onClick: onOpenApiSettings, title: isZh ? '設定 Gemini Enterprise API' : 'Configure API' }, '⚙'),
          h('button', { className: 'chat-close-btn', onClick: onToggle, title: isZh ? '收合' : 'Close' }, '×')
        )
      ),
      h(
        'div',
        { className: 'chat-messages' },
        messages.map((m, idx) =>
          h(
            'div',
            { key: idx, className: `chat-msg ${m.role}` },
            h('div', null, m.text),
            m.actions && m.actions.length > 0 &&
              h(
                'div',
                { className: 'chat-actions-row' },
                m.actions.map((act, aIdx) =>
                  h(
                    'button',
                    {
                      key: aIdx,
                      className: 'btn btn-ocean btn-sm',
                      onClick: () => {
                        if (act.type === 'ask') sendText(act.prompt);
                        else onAction(act);
                      }
                    },
                    act.label
                  )
                )
              )
          )
        ),
        h('div', { ref: listEndRef })
      ),
      h(
        'div',
        { className: 'chat-quick-bar' },
        quickPrompts.map((qp) =>
          h(
            'button',
            { key: qp, className: 'chat-quick-chip', onClick: () => sendText(qp) },
            qp
          )
        )
      ),
      h(
        'form',
        {
          className: 'chat-input-row',
          onSubmit: (e) => {
            e.preventDefault();
            sendText();
          }
        },
        h('input', {
          className: 'chat-input',
          type: 'text',
          value: input,
          onChange: (e) => setInput(e.target.value),
          placeholder: isZh ? '問問景點、雨備、公休、檢疫...' : 'Ask spots, rain, hours, customs...'
        }),
        h('button', { type: 'submit', className: 'chat-send-btn', disabled: sending }, sending ? '...' : (isZh ? '發送' : 'Send'))
      )
    );
  }

  // ====== Main App ======
  function App() {
    const saved = useMemo(() => loadSavedState(), []);

    const [lang, setLang] = useState(saved?.lang || 'zh');
    const [travelerMode, setTravelerMode] = useState(saved?.travelerMode || 'Taiwan_FIT');
    const [visitDay, setVisitDay] = useState(
      typeof saved?.visitDay === 'number' ? saved.visitDay : new Date().getDay()
    );
    const [transport, setTransport] = useState(saved?.transport || 'transit');
    const [rainMode, setRainMode] = useState(!!saved?.rainMode);
    const [activeTab, setActiveTab] = useState('explore');

    // Weather state: weatherSourceMode = 'live' | 'sunny' | 'light_rain' | 'heavy_rain'
    const [weatherSourceMode, setWeatherSourceMode] = useState('live');
    const [liveWeather, setLiveWeather] = useState(null);
    const [loadingWeather, setLoadingWeather] = useState(false);
    const [cwaDistrict, setCwaDistrict] = useState('仁愛區');
    const [showCwaModal, setShowCwaModal] = useState(false);
    const [googleRatings, setGoogleRatings] = useState(() => getCachedGoogleRatings());
    const [routeLegs, setRouteLegs] = useState({});
    const [showMap, setShowMap] = useState(saved && typeof saved.showMap === 'boolean' ? saved.showMap : true);
    const [chatOpen, setChatOpen] = useState(false);
    const [geminiCfg, setGeminiCfg] = useState(() => getGeminiConfig());

    // Explore filters
    const [zoneFilter, setZoneFilter] = useState('ALL');
    const [catFilter, setCatFilter] = useState('ALL');
    const [onlyOpen, setOnlyOpen] = useState(false);
    const [onlyIndoor, setOnlyIndoor] = useState(false);
    const [searchText, setSearchText] = useState('');
    const [selectedPlaceId, setSelectedPlaceId] = useState('KL_05');
    const [detailPlaceId, setDetailPlaceId] = useState(null);

    // Itinerary state (multi-day array)
    const [itineraryDays, setItineraryDays] = useState(() => {
      if (saved && Array.isArray(saved.itineraryDays) && saved.itineraryDays.length) {
        return saved.itineraryDays;
      }
      return [{ dayLabelZh: '第 1 天', dayLabelEn: 'Day 1', ids: ['KL_01', 'KL_03', 'KL_05', 'KL_16', 'KL_11', 'KL_19'] }];
    });
    const [presetChanges, setPresetChanges] = useState([]);
    const [toastMsg, setToastMsg] = useState('');

    const showToast = useCallback((msg) => {
      setToastMsg(msg);
      setTimeout(() => setToastMsg((prev) => (prev === msg ? '' : prev)), 2600);
    }, []);

    // Persist preferences & itinerary to localStorage
    useEffect(() => {
      try {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({ lang, travelerMode, visitDay, transport, rainMode, showMap, itineraryDays })
        );
      } catch (e) {
        // Ignore quota errors
      }
    }, [lang, travelerMode, visitDay, transport, rainMode, showMap, itineraryDays]);

    // Fetch live Open-Meteo Keelung weather on load
    const refreshLiveWeather = useCallback(async () => {
      setLoadingWeather(true);
      const data = await fetchLiveKeelungWeather();
      setLiveWeather(data);
      setLoadingWeather(false);
    }, []);

    useEffect(() => {
      refreshLiveWeather();
    }, [refreshLiveWeather]);

    const weather = useMemo(() => {
      if (weatherSourceMode === 'live') {
        const base = liveWeather || { ...SIM_SCENARIOS.light_rain, source: 'fallback' };
        if (base.source === 'cwa' && base.districts && base.districts[cwaDistrict]) {
          return { ...base.districts[cwaDistrict], districts: base.districts };
        }
        return base;
      }
      return SIM_SCENARIOS[weatherSourceMode] || SIM_SCENARIOS.sunny;
    }, [weatherSourceMode, liveWeather, cwaDistrict]);

    // Compute real Google Routes API travel legs when viewing Itinerary with a Google API key saved
    useEffect(() => {
      if (activeTab !== 'itinerary') return;
      const key = getSavedGoogleKey();
      if (!key) return;
      let cancelled = false;
      (async () => {
        const nextLegs = {};
        for (let dIdx = 0; dIdx < itineraryDays.length; dIdx++) {
          const ids = itineraryDays[dIdx].ids;
          for (let i = 0; i < ids.length - 1; i++) {
            const legKey = `${ids[i]}->${ids[i + 1]}:${transport}`;
            if (routeLegs[legKey]) {
              nextLegs[legKey] = routeLegs[legKey];
              continue;
            }
            const res = await computeGoogleLeg(getPlace(ids[i]), getPlace(ids[i + 1]), transport, key);
            if (res && !cancelled) nextLegs[legKey] = res;
          }
        }
        if (!cancelled && Object.keys(nextLegs).length > 0) {
          setRouteLegs((prev) => ({ ...prev, ...nextLegs }));
        }
      })();
      return () => { cancelled = true; };
    }, [activeTab, itineraryDays, transport]);

    const t = I18N[lang];
    const ctx = useMemo(
      () => ({ lang, travelerMode, visitDay, rainMode, weather, transport }),
      [lang, travelerMode, visitDay, rainMode, weather, transport]
    );

    // Flatten itinerary IDs for quick membership check
    const tripIdSet = useMemo(() => {
      const s = new Set();
      itineraryDays.forEach((d) => d.ids.forEach((id) => s.add(id)));
      return s;
    }, [itineraryDays]);

    const totalStops = useMemo(
      () => itineraryDays.reduce((acc, d) => acc + d.ids.length, 0),
      [itineraryDays]
    );

    // Counts for selected day
    const dayStats = useMemo(() => {
      let open = 0;
      let closed = 0;
      PLACES.forEach((p) => {
        if (isClosedOnDay(p, visitDay)) closed++;
        else open++;
      });
      return { open, closed };
    }, [visitDay]);

    // Filtered places for Explore view
    const filteredPlaces = useMemo(() => {
      const q = searchText.trim().toLowerCase();
      return PLACES.filter((p) => {
        if (zoneFilter !== 'ALL' && p.zone_cluster !== zoneFilter) return false;
        if (catFilter !== 'ALL' && p.category !== catFilter) return false;
        if (onlyOpen && isClosedOnDay(p, visitDay)) return false;
        if (onlyIndoor && p.indoor_type === 'Outdoor_戶外') return false;
        if (q) {
          const hay = [
            p.place_id,
            p.name_zh,
            p.name_en,
            p.short_desc_zh,
            p.short_desc_en,
            p.category,
            p.bus_routes_zh,
            p.parking_node
          ].join(' ').toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }, [zoneFilter, catFilter, onlyOpen, onlyIndoor, searchText, visitDay]);

    // Toggle a place into Day 1 or remove from all days
    const handleToggleTrip = useCallback((placeId) => {
      const p = getPlace(placeId);
      setItineraryDays((prev) => {
        const exists = prev.some((d) => d.ids.includes(placeId));
        if (exists) {
          showToast(lang === 'zh' ? `已將「${p?.name_zh}」移出行程` : `Removed "${p?.name_en}"`);
          return prev.map((d) => ({ ...d, ids: d.ids.filter((id) => id !== placeId) }));
        }
        showToast(lang === 'zh' ? `已加入「${p?.name_zh}」到第 1 天行程` : `Added "${p?.name_en}" to Day 1`);
        const next = prev.length ? [...prev] : [{ dayLabelZh: '第 1 天', dayLabelEn: 'Day 1', ids: [] }];
        next[0] = { ...next[0], ids: [...next[0].ids, placeId] };
        return next;
      });
    }, [lang, showToast]);

    // Swap a stop in-place (or focus replacement in Explore)
    const handleSwapPlace = useCallback((fromId, toId) => {
      const target = getPlace(toId);
      const from = getPlace(fromId);
      if (!target) return;

      const inTrip = tripIdSet.has(fromId);
      if (inTrip) {
        setItineraryDays((prev) =>
          prev.map((d) => {
            if (!d.ids.includes(fromId)) return d;
            const nextIds = [];
            const seen = new Set();
            d.ids.forEach((id) => {
              const chosen = id === fromId ? toId : id;
              if (!seen.has(chosen)) {
                seen.add(chosen);
                nextIds.push(chosen);
              }
            });
            return { ...d, ids: nextIds };
          })
        );
        showToast(
          lang === 'zh'
            ? `已將「${from?.name_zh}」切換為「${target.name_zh}」`
            : `Swapped "${from?.name_en}" → "${target.name_en}"`
        );
      } else {
        setSelectedPlaceId(toId);
        setDetailPlaceId(toId);
        showToast(
          lang === 'zh'
            ? `為您切換檢視備案「${target.name_zh}」`
            : `Showing backup "${target.name_en}"`
        );
      }
    }, [tripIdSet, lang, showToast]);

    // Apply Smart Preset
    const handleApplyPreset = (preset) => {
      const res = buildAdaptedPreset(preset, ctx);
      setItineraryDays(res.days);
      setPresetChanges(res.changes);
      showToast(lang === 'zh' ? `已套用「${preset.titleZh}」` : `Applied "${preset.titleEn}"`);
    };

    // Itinerary stop controls
    const moveStop = (dayIdx, stopIdx, delta) => {
      setItineraryDays((prev) =>
        prev.map((d, idx) => {
          if (idx !== dayIdx) return d;
          const next = [...d.ids];
          const targetIdx = stopIdx + delta;
          if (targetIdx < 0 || targetIdx >= next.length) return d;
          const tmp = next[stopIdx];
          next[stopIdx] = next[targetIdx];
          next[targetIdx] = tmp;
          return { ...d, ids: next };
        })
      );
    };

    const removeStop = (dayIdx, stopIdx) => {
      setItineraryDays((prev) =>
        prev.map((d, idx) => {
          if (idx !== dayIdx) return d;
          return { ...d, ids: d.ids.filter((_, i) => i !== stopIdx) };
        })
      );
    };

    const replaceStopInDay = (dayIdx, stopIdx, newId) => {
      const np = getPlace(newId);
      setItineraryDays((prev) =>
        prev.map((d, idx) => {
          if (idx !== dayIdx) return d;
          const next = [...d.ids];
          next[stopIdx] = newId;
          const dedup = [];
          const seen = new Set();
          next.forEach((id) => {
            if (!seen.has(id)) {
              seen.add(id);
              dedup.push(id);
            }
          });
          return { ...d, ids: dedup };
        })
      );
      if (np) {
        showToast(lang === 'zh' ? `已替換為「${np.name_zh}」` : `Replaced with "${np.name_en}"`);
      }
    };

    // Batch health fixers
    const fixAllInItinerary = (kind) => {
      let count = 0;
      setItineraryDays((prev) =>
        prev.map((d) => {
          const nextIds = [];
          const seen = new Set();
          d.ids.forEach((id) => {
            const p = getPlace(id);
            if (!p) return;
            const ev = evaluatePlace(p, ctx);
            let outId = id;
            if (kind === 'rain' && ev.isOutdoor && ev.rainBackup) {
              outId = ev.rainBackup.place_id;
              count++;
            } else if (kind === 'closed' && ev.closed && ev.closedAlt) {
              outId = ev.closedAlt.place_id;
              count++;
            } else if (kind === 'customs' && ev.customsAlert) {
              outId = 'KL_19';
              count++;
            }
            if (!seen.has(outId)) {
              seen.add(outId);
              nextIds.push(outId);
            }
          });
          return { ...d, ids: nextIds };
        })
      );
      showToast(
        lang === 'zh'
          ? `已完成智慧替換（共調整 ${count} 處）`
          : `Auto-fixed ${count} stop(s)`
      );
    };

    // Export actions
    const handleCopyText = async () => {
      const txt = formatItineraryText(itineraryDays, ctx);
      try {
        await navigator.clipboard.writeText(txt);
        showToast(t.copied);
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = txt;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        showToast(t.copied);
      }
    };

    const handleDownloadJson = () => {
      const payload = {
        app: 'KeelungGo',
        exportedAt: new Date().toISOString(),
        settings: { lang, travelerMode, visitDay, transport, rainMode },
        itinerary: itineraryDays.map((d) => ({
          label: lang === 'zh' ? d.dayLabelZh : d.dayLabelEn,
          places: d.ids.map((id) => getPlace(id)).filter(Boolean)
        }))
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'keelunggo-itinerary.json';
      a.click();
      URL.revokeObjectURL(url);
      showToast(lang === 'zh' ? '已下載 keelunggo-itinerary.json' : 'Downloaded keelunggo-itinerary.json');
    };

    // Itinerary Health Summary
    const health = useMemo(() => {
      let closedCount = 0;
      let outdoorCount = 0;
      let customsCount = 0;
      let estMin = 0;
      const buses = new Set();
      const parkings = new Set();

      itineraryDays.forEach((d) => {
        d.ids.forEach((id) => {
          const p = getPlace(id);
          if (!p) return;
          const ev = evaluatePlace(p, ctx);
          estMin += p.stay_min;
          if (ev.closed) closedCount++;
          if (ev.isOutdoor) outdoorCount++;
          if (ev.customsAlert) customsCount++;
          (p.bus_codes || []).forEach((b) => buses.add(b));
          if (p.parking_node) parkings.add(p.parking_node);
        });
      });

      return {
        closedCount,
        outdoorCount,
        customsCount,
        estMin,
        buses: Array.from(buses),
        parkings: Array.from(parkings)
      };
    }, [itineraryDays, ctx]);

    // Contextual Advice String
    const rainAdviceStr = useMemo(() => {
      const prob = weather.rainProb;
      if (prob >= 70) return t.rainAdviceHeavy.replace('{prob}', prob);
      if (prob >= 30) return t.rainAdviceLight.replace('{prob}', prob);
      return t.rainAdviceClear.replace('{prob}', prob);
    }, [weather, t]);

    const heavyRainActive = weather.rainProb >= 70 || weather.scenario === 'heavy_rain' || rainMode;

    // Handle interactive action buttons inside Travel Genius AI Chatbox
    const handleChatAction = (act) => {
      if (!act) return;
      if (act.type === 'open_detail' && act.placeId) {
        setSelectedPlaceId(act.placeId);
        setDetailPlaceId(act.placeId);
      } else if (act.type === 'add_trip' && act.placeId) {
        if (!tripIdSet.has(act.placeId)) handleToggleTrip(act.placeId);
        else showToast(lang === 'zh' ? '此據點已在行程中！' : 'Already in your itinerary!');
      } else if (act.type === 'apply_preset' && act.presetId) {
        const preset = PRESETS.find((pr) => pr.id === act.presetId);
        if (preset) {
          handleApplyPreset(preset);
          setActiveTab('itinerary');
        }
      } else if (act.type === 'go_tab' && act.tab) {
        setActiveTab(act.tab);
      } else if (act.type === 'enable_rain') {
        setRainMode(true);
        showToast(lang === 'zh' ? '已開啟全雨都模式 ☔' : 'Full Rain Mode ON ☔');
      } else if (act.type === 'toggle_rain') {
        setRainMode((v) => !v);
      } else if (act.type === 'filter_indoor') {
        setOnlyIndoor(true);
        setActiveTab('explore');
      } else if (act.type === 'filter_open') {
        setOnlyOpen(true);
        setActiveTab('explore');
      } else if (act.type === 'set_day' && typeof act.dayKey === 'number') {
        setVisitDay(act.dayKey);
      } else if (act.type === 'set_transport' && act.transport) {
        setTransport(act.transport);
      } else if (act.type === 'toggle_map') {
        setShowMap((v) => !v);
      }
    };

    // Reset Filters
    const resetFilters = () => {
      setZoneFilter('ALL');
      setCatFilter('ALL');
      setOnlyOpen(false);
      setOnlyIndoor(false);
      setSearchText('');
    };

    return h(
      'div',
      null,
      // ====== Sticky Top Bar ======
      h(
        'header',
        { className: 'topbar' },
        h(
          'div',
          { className: 'topbar-inner' },
          h(
            'div',
            { className: 'brand' },
            h(LogoMark),
            h(
              'div',
              null,
              h(
                'div',
                { className: 'brand-title' },
                h('span', null, t.brandTitle),
                h('span', { className: 'brand-sub' }, t.brandSub)
              ),
              h('div', { className: 'brand-tag' }, t.brandTag)
            )
          ),
          h(
            'div',
            { className: 'topbar-controls' },
            // View Tabs
            h(
              'nav',
              { className: 'nav-tabs', 'aria-label': 'Navigation' },
              h(
                'button',
                {
                  className: `nav-tab ${activeTab === 'explore' ? 'active' : ''}`,
                  onClick: () => setActiveTab('explore')
                },
                `📍 ${t.tabExplore}`
              ),
              h(
                'button',
                {
                  className: `nav-tab ${activeTab === 'itinerary' ? 'active' : ''}`,
                  onClick: () => setActiveTab('itinerary')
                },
                `🧳 ${t.tabItinerary}`,
                h('span', { className: 'badge-count' }, totalStops)
              )
            ),
            // Decoupled Traveler Mode toggle
            h(
              'div',
              { className: 'seg-group', role: 'group', 'aria-label': t.modeLabel },
              h(
                'button',
                {
                  className: `seg-btn ${travelerMode === 'Taiwan_FIT' ? 'active' : ''}`,
                  onClick: () => setTravelerMode('Taiwan_FIT')
                },
                `🇹🇼 ${t.modeTaiwan}`
              ),
              h(
                'button',
                {
                  className: `seg-btn ${travelerMode === 'Foreign_FIT' ? 'active-accent' : ''}`,
                  onClick: () => setTravelerMode('Foreign_FIT')
                },
                `🚢 ${t.modeForeign}`
              )
            ),
            // Decoupled Language toggle
            h(
              'div',
              { className: 'seg-group', role: 'group', 'aria-label': t.langLabel },
              h(
                'button',
                {
                  className: `seg-btn ${lang === 'zh' ? 'active' : ''}`,
                  onClick: () => setLang('zh')
                },
                '繁中'
              ),
              h(
                'button',
                {
                  className: `seg-btn ${lang === 'en' ? 'active' : ''}`,
                  onClick: () => setLang('en')
                },
                'EN'
              )
            )
          )
        )
      ),

      // ====== Smart Context Strip (Day / Weather / Transport / Non-Forced Rain Mode) ======
      h(
        'section',
        { className: 'context-shell' },
        h(
          'div',
          { className: 'context-inner' },
          h(
            'div',
            { className: 'context-grid' },
            // Day Selector
            h(
              'div',
              { className: 'ctrl-card' },
              h(
                'div',
                { className: 'ctrl-head' },
                h('span', null, `📅 ${t.dayLabel}`),
                h('span', { style: { fontWeight: 700, color: dayStats.closed > 2 ? '#fde68a' : '#86efac' } }, `${t.openCount} ${dayStats.open} / ${t.closedCount} ${dayStats.closed}`)
              ),
              h(
                'div',
                { className: 'day-pills' },
                DAYS.map((d) =>
                  h(
                    'button',
                    {
                      key: d.key,
                      className: `pill-dark ${visitDay === d.key ? 'active' : ''} ${d.key === 1 ? 'mon-dot' : ''}`,
                      onClick: () => setVisitDay(d.key)
                    },
                    lang === 'zh' ? d.shortZh : d.shortEn
                  )
                )
              )
            ),
            // Weather Sensor + Simulation Overrides
            h(
              'div',
              { className: 'ctrl-card' },
              h(
                'div',
                { className: 'ctrl-head' },
                h('span', null, `🌦️ ${t.weatherLabel}`),
                h(
                  'div',
                  { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                  h(
                    'span',
                    { className: `source-chip ${weather.source === 'live' || weather.source === 'cwa' || weather.source === 'google' ? '' : 'sim'}` },
                    weather.source === 'google'
                      ? `🌐 ${t.dataSourceGoogle}`
                      : weather.source === 'cwa'
                        ? `🏛️ ${t.dataSourceCwa}`
                        : weather.source === 'live'
                          ? t.dataSourceLive
                          : weather.source === 'fallback'
                            ? t.dataSourceFallback
                            : t.dataSourceSim
                  ),
                  h(
                    'button',
                    { className: 'mini-refresh', onClick: () => setShowCwaModal(true) },
                    `🔑 ${t.cwaApiBtn}`
                  ),
                  weatherSourceMode === 'live' &&
                    h('button', { className: 'mini-refresh', onClick: refreshLiveWeather }, loadingWeather ? '...' : t.weatherRefresh)
                )
              ),
              h(
                'div',
                { className: 'weather-pills' },
                [
                  { id: 'live', label: `📡 ${t.liveWeather}` },
                  { id: 'sunny', label: `☀️ ${t.simSunny}` },
                  { id: 'light_rain', label: `🌦️ ${t.simLight}` },
                  { id: 'heavy_rain', label: `⛈️ ${t.simHeavy}` }
                ].map((opt) =>
                  h(
                    'button',
                    {
                      key: opt.id,
                      className: `pill-dark ${weatherSourceMode === opt.id ? 'active' : ''}`,
                      onClick: () => setWeatherSourceMode(opt.id)
                    },
                    opt.label
                  )
                )
              ),
              h(
                'div',
                { className: 'weather-readout' },
                h(
                  'div',
                  { className: 'weather-stat' },
                  h('span', { style: { fontSize: '1.25rem' } }, weatherEmoji(weather.weatherCode, weather.rainProb)),
                  h('span', { className: 'weather-temp' }, `${weather.temp}°C`),
                  h('span', null, lang === 'zh' ? weather.conditionZh : weather.conditionEn)
                ),
                h(
                  'div',
                  { className: 'weather-meta', style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                  weather.source === 'cwa' && weather.districts &&
                    ['仁愛區', '中正區'].filter((d) => weather.districts[d]).map((d) =>
                      h(
                        'button',
                        {
                          key: d,
                          className: `pill-dark ${cwaDistrict === d ? 'active' : ''}`,
                          style: { padding: '2px 8px', fontSize: '0.7rem' },
                          onClick: () => setCwaDistrict(d)
                        },
                        d === '仁愛區' ? (lang === 'zh' ? '仁愛區(A)' : "Ren'ai (A)") : (lang === 'zh' ? '中正區(B)' : 'Zhongzheng (B)')
                      )
                    ),
                  h(
                    'span',
                    null,
                    lang === 'zh'
                      ? `降雨機率 ${weather.rainProb}% · 風速 ${weather.windKmh} km/h${weather.gustKmh ? `（陣風 ${weather.gustKmh}）` : ''}${weather.feelsLike !== undefined ? ` · 體感 ${weather.feelsLike}°C` : ''}`
                      : `Rain ${weather.rainProb}% · Wind ${weather.windKmh} km/h${weather.gustKmh ? ` (gust ${weather.gustKmh})` : ''}${weather.feelsLike !== undefined ? ` · Feels ${weather.feelsLike}°C` : ''}`
                  )
                )
              )
            ),
            // Transport Mode Selector
            h(
              'div',
              { className: 'ctrl-card' },
              h('div', { className: 'ctrl-head' }, h('span', null, `🚦 ${t.transportLabel}`)),
              h(
                'div',
                { className: 'transport-pills' },
                [
                  { id: 'transit', label: `🚌 ${t.transit}` },
                  { id: 'car', label: `🚗 ${t.car}` },
                  { id: 'scooter', label: `🛵 ${t.scooter}` }
                ].map((opt) =>
                  h(
                    'button',
                    {
                      key: opt.id,
                      className: `pill-dark ${transport === opt.id ? 'active' : ''}`,
                      onClick: () => setTransport(opt.id)
                    },
                    opt.label
                  )
                )
              ),
              h(
                'div',
                { className: 'weather-meta', style: { lineHeight: 1.35 } },
                transport === 'transit'
                  ? (lang === 'zh' ? '綁定市區步行圈與 101 / 103 / 791 / T99 公車' : 'Links downtown walk + Buses 101 / 103 / 791 / T99')
                  : transport === 'car'
                    ? (lang === 'zh' ? '避開廟口窄巷，導向東岸／博愛／正濱大型停車場' : 'Avoids narrow alleys; directs to major parking lots')
                    : (lang === 'zh' ? '高機動巷弄路線；遇大雨自動彈出濱海風雨警示' : 'Agile lanes; auto wind/rain alerts on coastal roads')
              )
            )
          ),

          // Non-forced Full Rain Mode bar
          h(
            'div',
            { className: 'rain-toggle-row' },
            h('div', { className: 'rain-advice-text' }, `☂️ ${rainAdviceStr}`),
            h(
              'button',
              {
                className: `rain-cta-btn ${rainMode ? 'active' : ''}`,
                onClick: () => setRainMode((v) => !v)
              },
              rainMode ? `☔ ${t.rainModeOn}` : `🌧️ ${t.rainModeOff}`
            )
          )
        )
      ),

      // ====== Main Content ======
      h(
        'main',
        { className: 'main-wrap' },
        // Smart Contextual Alert Stack
        h(
          'div',
          { className: 'alerts-stack' },
          travelerMode === 'Foreign_FIT' &&
            h(
              'div',
              { className: 'alert-banner danger' },
              h('span', { className: 'alert-icon' }, '🛂'),
              h('div', null, h('strong', null, `${t.foreignCustomsBannerTitle}：`), t.foreignCustomsBannerDesc)
            ),
          transport === 'scooter' && heavyRainActive &&
            h(
              'div',
              { className: 'alert-banner danger' },
              h('span', { className: 'alert-icon' }, '⚠️'),
              h('div', null, h('strong', null, `${t.scooterHeavyTitle}：`), t.scooterHeavyDesc)
            ),
          travelerMode === 'Foreign_FIT' && (transport === 'car' || transport === 'scooter') &&
            h(
              'div',
              { className: 'alert-banner warn' },
              h('span', { className: 'alert-icon' }, '🪪'),
              h('div', null, h('strong', null, `${t.idpReminderTitle}：`), t.idpReminderDesc)
            ),
          visitDay === 1 &&
            h(
              'div',
              { className: 'alert-banner warn' },
              h('span', { className: 'alert-icon' }, '📅'),
              h('div', null, h('strong', null, `${t.mondayTipTitle}：`), t.mondayTipDesc)
            ),
          visitDay === 2 &&
            h(
              'div',
              { className: 'alert-banner info' },
              h('span', { className: 'alert-icon' }, '📅'),
              h('div', null, h('strong', null, `${t.tueTipTitle}：`), t.tueTipDesc)
            ),
          visitDay === 3 &&
            h(
              'div',
              { className: 'alert-banner info' },
              h('span', { className: 'alert-icon' }, '📅'),
              h('div', null, h('strong', null, `${t.wedTipTitle}：`), t.wedTipDesc)
            ),
          visitDay === 4 &&
            h(
              'div',
              { className: 'alert-banner info' },
              h('span', { className: 'alert-icon' }, '📅'),
              h('div', null, h('strong', null, `${t.thuTipTitle}：`), t.thuTipDesc)
            ),
          (visitDay === 5 || visitDay === 6 || visitDay === 0) &&
            h(
              'div',
              { className: 'alert-banner ok' },
              h('span', { className: 'alert-icon' }, '✨'),
              h('div', null, h('strong', null, t.bestDayBadge))
            )
        ),

        // ====== EXPLORE TAB ======
        activeTab === 'explore' &&
          h(
            'div',
            null,
            // Filter Panel
            h(
              'div',
              { className: 'filter-panel' },
              h(
                'div',
                { className: 'filter-row' },
                h(
                  'div',
                  { className: 'search-input-wrap' },
                  h(SearchIcon),
                  h('input', {
                    className: 'search-input',
                    type: 'text',
                    value: searchText,
                    onChange: (e) => setSearchText(e.target.value),
                    placeholder: t.searchPlaceholder
                  })
                ),
                h(
                  'label',
                  { className: 'toggle-check' },
                  h('input', { type: 'checkbox', checked: onlyOpen, onChange: (e) => setOnlyOpen(e.target.checked) }),
                  t.onlyOpen
                ),
                h(
                  'label',
                  { className: 'toggle-check' },
                  h('input', { type: 'checkbox', checked: onlyIndoor, onChange: (e) => setOnlyIndoor(e.target.checked) }),
                  t.onlyIndoor
                ),
                (zoneFilter !== 'ALL' || catFilter !== 'ALL' || onlyOpen || onlyIndoor || searchText) &&
                  h('button', { className: 'btn btn-sm', onClick: resetFilters }, t.resetFilters)
              ),
              h(
                'div',
                { className: 'filter-row' },
                h('button', { className: `chip ${zoneFilter === 'ALL' ? 'active' : ''}`, onClick: () => setZoneFilter('ALL') }, `${t.allZones} (${PLACES.length})`),
                Object.values(ZONE_META).map((z) => {
                  const cnt = PLACES.filter((p) => p.zone_cluster === z.id).length;
                  return h(
                    'button',
                    {
                      key: z.id,
                      className: `chip ${zoneFilter === z.id ? 'active' : ''}`,
                      onClick: () => setZoneFilter(z.id)
                    },
                    h('span', { className: 'chip-dot', style: { background: z.color } }),
                    `${lang === 'zh' ? z.labelZh : z.labelEn} (${cnt})`
                  );
                })
              ),
              h(
                'div',
                { className: 'filter-row' },
                h('button', { className: `chip ${catFilter === 'ALL' ? 'active' : ''}`, onClick: () => setCatFilter('ALL') }, t.allCategories),
                Object.keys(CATEGORY_META).map((ck) =>
                  h(
                    'button',
                    {
                      key: ck,
                      className: `chip ${catFilter === ck ? 'active' : ''}`,
                      onClick: () => setCatFilter(ck)
                    },
                    lang === 'zh' ? CATEGORY_META[ck].zh : CATEGORY_META[ck].en
                  )
                ),
                h(
                  'div',
                  { className: 'stats-right' },
                  h(
                    'span',
                    null,
                    lang === 'zh'
                      ? `顯示 ${filteredPlaces.length} / ${PLACES.length} 處據點`
                      : `Showing ${filteredPlaces.length} / ${PLACES.length} spots`
                  ),
                  h(
                    'button',
                    {
                      className: `map-toggle-btn ${showMap ? 'active' : ''}`,
                      onClick: () => setShowMap((v) => !v)
                    },
                    showMap
                      ? (lang === 'zh' ? '🗺️ 隱藏地圖' : '🗺️ Hide Map')
                      : (lang === 'zh' ? '🗺️ 開啟地圖' : '🗺️ Show Map')
                  )
                )
              )
            ),

            // Explore Split: Cards Grid + Optional Sticky Map
            h(
              'div',
              { className: `explore-split ${showMap ? '' : 'map-hidden'}` },
              filteredPlaces.length === 0
                ? h('div', { className: 'empty-state' }, t.noResults)
                : h(
                    'div',
                    { className: 'cards-grid' },
                    filteredPlaces.map((place) => {
                      const ev = evaluatePlace(place, ctx);
                      return h(PlaceCard, {
                        key: place.place_id,
                        place,
                        ev,
                        ctx,
                        t,
                        isSelected: selectedPlaceId === place.place_id,
                        isInTrip: tripIdSet.has(place.place_id),
                        googleRatingInfo: googleRatings[place.place_id] || null,
                        onSelect: (id) => setSelectedPlaceId(id),
                        onOpenDetail: (id) => setDetailPlaceId(id),
                        onToggleTrip: handleToggleTrip,
                        onSwapToPlace: handleSwapPlace
                      });
                    })
                  ),
              showMap &&
                h(KeelungMap, {
                  mode: 'explore',
                  places: filteredPlaces,
                  itineraryDays,
                  ctx,
                  selectedId: selectedPlaceId,
                  onSelectPlace: (id) => setSelectedPlaceId(id),
                  onOpenDetail: (id) => setDetailPlaceId(id),
                  t
                })
            )
          ),

        // ====== ITINERARY TAB ======
        activeTab === 'itinerary' &&
          h(
            'div',
            null,
            // Smart Presets Section
            h(
              'section',
              { className: 'presets-section' },
              h('h2', { className: 'section-heading' }, `⚡ ${t.presetHeading}`),
              h('p', { className: 'section-sub' }, t.presetSub),
              h(
                'div',
                { className: 'presets-grid' },
                PRESETS.map((preset) =>
                  h(
                    'div',
                    { key: preset.id, className: 'preset-card' },
                    h('span', { className: 'tag zone-a', style: { alignSelf: 'flex-start' } }, lang === 'zh' ? preset.badgeZh : preset.badgeEn),
                    h('div', { className: 'preset-title' }, lang === 'zh' ? preset.titleZh : preset.titleEn),
                    h('p', { className: 'preset-desc' }, lang === 'zh' ? preset.descZh : preset.descEn),
                    h(
                      'button',
                      { className: 'btn btn-primary', onClick: () => handleApplyPreset(preset) },
                      t.applyPreset
                    )
                  )
                )
              ),
              presetChanges.length > 0 &&
                h(
                  'div',
                  { className: 'changes-log' },
                  h('strong', null, lang === 'zh' ? '🧠 本次套用自動執行的 Ontology 避雷調整：' : '🧠 Automatic Ontology adjustments applied:'),
                  h('ul', null, presetChanges.map((c, idx) => h('li', { key: idx }, lang === 'zh' ? c.zh : c.en)))
                )
            ),

            // Itinerary View Toolbar (Map Open/Close toggle!)
            h(
              'div',
              { className: 'itinerary-toolbar' },
              h(
                'div',
                { style: { fontSize: '0.88rem', fontWeight: 800, color: 'var(--espresso-900)' } },
                lang === 'zh' ? '🧭 行程規劃與動線對照' : '🧭 Itinerary & Route Comparison'
              ),
              h(
                'button',
                {
                  className: `map-toggle-btn ${showMap ? 'active' : ''}`,
                  onClick: () => setShowMap((v) => !v)
                },
                showMap
                  ? (lang === 'zh' ? '🗺️ 關閉地圖（寬版專注看行程）' : '🗺️ Hide Map (Focus on Trip)')
                  : (lang === 'zh' ? '🗺️ 開啟地圖（邊看行程邊對照）' : '🗺️ Show Map (Compare Route)')
              )
            ),

            // Itinerary Split: Health + Day Blocks | Optional Synchronized Route Map
            h(
              'div',
              { className: `itinerary-split ${showMap ? '' : 'map-hidden'}` },
              h(
                'div',
                null,
                // Health Check Panel
                h(
                  'div',
                  { className: 'health-panel' },
                  h('h3', { className: 'section-heading', style: { marginBottom: 2 } }, `🩺 ${t.healthCheck}`),
                  h(
                    'div',
                    { className: 'health-stats' },
                    h('div', { className: 'stat-box' }, h('div', { className: 'stat-val' }, `${totalStops} ${t.totalStops}`), h('div', { className: 'stat-label' }, lang === 'zh' ? '已排入據點' : 'Total Stops')),
                    h('div', { className: 'stat-box' }, h('div', { className: 'stat-val' }, `${health.estMin} ${t.minutes}`), h('div', { className: 'stat-label' }, t.estTime)),
                    h('div', { className: 'stat-box' }, h('div', { className: 'stat-val', style: { color: health.closedCount ? '#b91c1c' : '#059669' } }, health.closedCount), h('div', { className: 'stat-label' }, t.closedToday)),
                    h('div', { className: 'stat-box' }, h('div', { className: 'stat-val', style: { color: health.outdoorCount ? '#b45309' : '#059669' } }, health.outdoorCount), h('div', { className: 'stat-label' }, lang === 'zh' ? '戶外據點' : 'Outdoor Spots')),
                    h('div', { className: 'stat-box' }, h('div', { className: 'stat-val', style: { color: health.customsCount ? '#dc2626' : '#059669' } }, health.customsCount), h('div', { className: 'stat-label' }, lang === 'zh' ? '檢疫警示' : 'Customs Alerts'))
                  ),
                  (health.buses.length > 0 || health.parkings.length > 0) &&
                    h(
                      'div',
                      { style: { fontSize: '0.78rem', color: 'var(--text-secondary)', display: 'flex', flexWrap: 'wrap', gap: 12 } },
                      health.buses.length > 0 && h('span', null, `🚌 ${t.busNeeded}: ${health.buses.join(', ')}`),
                      health.parkings.length > 0 && h('span', null, `🅿️ ${t.parkingNeeded}: ${health.parkings.map((pk) => lang === 'zh' ? pk : (PARKING_INFO[pk]?.en || pk)).join(' / ')}`)
                    ),
                  // One-click batch fixers
                  (health.customsCount > 0 || health.closedCount > 0 || (health.outdoorCount > 0 && (rainMode || weather.rainProb >= 30))) &&
                    h(
                      'div',
                      { style: { display: 'flex', flexWrap: 'wrap', gap: 7 } },
                      health.customsCount > 0 &&
                        h('button', { className: 'btn btn-soft-danger btn-sm', onClick: () => fixAllInItinerary('customs') }, `🛂 ${t.fixAllCustoms}`),
                      health.closedCount > 0 &&
                        h('button', { className: 'btn btn-soft-warn btn-sm', onClick: () => fixAllInItinerary('closed') }, `📅 ${t.fixAllClosed}`),
                      health.outdoorCount > 0 && (rainMode || weather.rainProb >= 30) &&
                        h('button', { className: 'btn btn-ocean btn-sm', onClick: () => fixAllInItinerary('rain') }, `☔ ${t.fixAllRain}`)
                    ),
                  // Export Bar
                  h(
                    'div',
                    { className: 'export-bar' },
                    h('button', { className: 'btn btn-primary btn-sm', onClick: handleCopyText, disabled: totalStops === 0 }, `📋 ${t.exportCopy}`),
                    h('button', { className: 'btn btn-sm', onClick: handleDownloadJson, disabled: totalStops === 0 }, `⬇️ ${t.exportJson}`),
                    h('button', { className: 'btn btn-sm', onClick: () => window.print(), disabled: totalStops === 0 }, `🖨️ ${t.exportPrint}`),
                    h(
                      'button',
                      {
                        className: 'btn btn-sm',
                        onClick: () => {
                          setItineraryDays([{ dayLabelZh: '第 1 天', dayLabelEn: 'Day 1', ids: [] }]);
                          setPresetChanges([]);
                        }
                      },
                      `🗑️ ${t.clearItinerary}`
                    )
                  )
                ),

                // Day Stop Lists
                totalStops === 0
                  ? h('div', { className: 'empty-state' }, t.emptyItinerary)
                  : itineraryDays.map((day, dIdx) =>
                      h(
                        'div',
                        { key: dIdx, className: 'day-block' },
                        h(
                          'div',
                          { className: 'day-header' },
                          h('div', { className: 'day-title' }, lang === 'zh' ? day.dayLabelZh : day.dayLabelEn),
                          h('span', { className: 'tag sample' }, `${day.ids.length} ${t.totalStops}`)
                        ),
                        day.ids.map((id, sIdx) => {
                          const p = getPlace(id);
                          if (!p) return null;
                          const ev = evaluatePlace(p, ctx);
                          const nextId = sIdx < day.ids.length - 1 ? day.ids[sIdx + 1] : null;
                          const legInfo = nextId ? routeLegs[`${id}->${nextId}:${transport}`] : null;
                          return h(
                            'div',
                            { key: `${dIdx}-${id}` },
                            h(
                              'div',
                              { className: `stop-item ${ev.closed ? 'closed' : ''} ${ev.customsAlert ? 'customs' : ''}` },
                              h('div', { className: 'stop-num' }, sIdx + 1),
                              h(
                                'div',
                                { className: 'stop-body' },
                                h(
                                  'div',
                                  { className: 'stop-head' },
                                  h(
                                    'div',
                                    null,
                                    h('div', { className: 'stop-name', style: { cursor: 'pointer' }, onClick: () => setDetailPlaceId(id) }, formatName(p, ctx.lang)),
                                    h(
                                      'div',
                                      { className: 'card-badges', style: { marginTop: 4 } },
                                      h('span', { className: `tag ${zoneClass(p.zone_cluster)}` }, lang === 'zh' ? ZONE_META[p.zone_cluster].labelZh : ZONE_META[p.zone_cluster].labelEn),
                                      h('span', { className: `tag ${INDOOR_META[p.indoor_type].badgeClass}` }, lang === 'zh' ? INDOOR_META[p.indoor_type].zh : INDOOR_META[p.indoor_type].en),
                                      ev.closed
                                        ? h('span', { className: 'tag closed' }, t.closedToday)
                                        : h('span', { className: 'tag open' }, t.openNow),
                                      ev.customsAlert && h('span', { className: 'tag customs-warn' }, `⚠️ ${t.customsDanger}`)
                                    )
                                  ),
                                  h(
                                    'div',
                                    { className: 'stop-controls' },
                                    h('button', { className: 'btn btn-sm', onClick: () => moveStop(dIdx, sIdx, -1), disabled: sIdx === 0, title: 'Move up' }, '↑'),
                                    h('button', { className: 'btn btn-sm', onClick: () => moveStop(dIdx, sIdx, 1), disabled: sIdx === day.ids.length - 1, title: 'Move down' }, '↓'),
                                    h('button', { className: 'btn btn-sm', onClick: () => removeStop(dIdx, sIdx), title: t.removeItinerary }, '×')
                                  )
                                ),
                                h(
                                  'div',
                                  { style: { fontSize: '0.76rem', color: 'var(--text-secondary)' } },
                                  ctx.transport === 'car'
                                    ? `🅿️ ${lang === 'zh' ? p.parking_node : (PARKING_INFO[p.parking_node]?.en || p.parking_node)} · ⏱ ${p.stay_min}${isZhLabel(lang)}`
                                    : `🚌 ${lang === 'zh' ? p.bus_routes_zh : p.bus_routes_en} · ⏱ ${p.stay_min}${isZhLabel(lang)}`
                                ),
                                h(
                                  'div',
                                  { style: { display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 2 } },
                                  ev.customsAlert &&
                                    h('button', { className: 'btn btn-soft-danger btn-sm', onClick: () => replaceStopInDay(dIdx, sIdx, 'KL_19') }, t.swapCustoms),
                                  ev.closed && ev.closedAlt &&
                                    h('button', { className: 'btn btn-soft-warn btn-sm', onClick: () => replaceStopInDay(dIdx, sIdx, ev.closedAlt.place_id) }, `${t.swapClosed} → ${formatName(ev.closedAlt, ctx.lang)}`),
                                  ev.isOutdoor && ev.rainBackup && !ev.closed &&
                                    h('button', { className: 'btn btn-ocean btn-sm', onClick: () => replaceStopInDay(dIdx, sIdx, ev.rainBackup.place_id) }, `☔ ${t.swapRain} → ${formatName(ev.rainBackup, ctx.lang)}`)
                                )
                              )
                            ),
                            legInfo &&
                              h(
                                'div',
                                { style: { fontSize: '0.73rem', color: 'var(--ocean-700)', fontWeight: 700, padding: '2px 0 8px 40px' } },
                                `↓ Google Routes (${transport === 'transit' ? (lang === 'zh' ? '步行' : 'Walk') : transport === 'scooter' ? (lang === 'zh' ? '機車' : 'Scooter') : (lang === 'zh' ? '開車' : 'Drive')}): ${legInfo.distanceKm} km · 約 ${legInfo.durationMin} ${lang === 'zh' ? '分' : 'min'}`
                              )
                          );
                        })
                      )
                    )
              ),

              showMap &&
                h(KeelungMap, {
                  mode: 'itinerary',
                  places: PLACES,
                  itineraryDays,
                  ctx,
                  selectedId: null,
                  onSelectPlace: () => {},
                  onOpenDetail: (id) => setDetailPlaceId(id),
                  t
                })
            )
          )
      ),

      // Footer transparency disclosure
      h('footer', { className: 'app-footer' }, t.footerDisclaimer),

      // Detail Modal
      detailPlaceId &&
        h(PlaceModal, {
          place: getPlace(detailPlaceId),
          ctx,
          t,
          isInTrip: tripIdSet.has(detailPlaceId),
          googleRatingInfo: googleRatings[detailPlaceId] || null,
          onClose: () => setDetailPlaceId(null),
          onToggleTrip: handleToggleTrip,
          onOpenPlace: (id) => {
            setSelectedPlaceId(id);
            setDetailPlaceId(id);
          }
        }),

      // CWA API Settings Modal
      showCwaModal &&
        h(CwaApiModal, {
          t,
          lang,
          onClose: () => setShowCwaModal(false),
          onConnected: (w) => {
            setLiveWeather(w);
            setWeatherSourceMode('live');
            showToast(t.cwaConnected);
          },
          onCleared: () => {
            setWeatherSourceMode('live');
            refreshLiveWeather();
          },
          onRatingsSynced: (ratingsMap) => {
            setGoogleRatings(ratingsMap);
          },
          onGeminiUpdated: (cfg) => {
            setGeminiCfg(cfg);
          }
        }),

      // AI Chatbox: 旅遊小天才
      h(TravelGeniusChat, {
        ctx,
        itineraryDays,
        isOpen: chatOpen,
        onToggle: () => setChatOpen((v) => !v),
        onAction: handleChatAction,
        geminiCfg,
        onOpenApiSettings: () => setShowCwaModal(true)
      }),

      // Toast Notification
      toastMsg && h('div', { className: 'toast' }, toastMsg)
    );
  }

  function isZhLabel(lang) {
    return lang === 'zh' ? ' 分鐘' : ' min';
  }

  const root = ReactDOM.createRoot(document.getElementById('root'));
  root.render(h(App));
})();
