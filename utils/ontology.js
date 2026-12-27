// KeelungGo・雨都智行 — Zero-Hallucination Ontology Decision Engine & i18n Strings
(function () {
  const { PLACES, DAYS } = window.KEELUNG_DATA;

  const PLACE_MAP = Object.create(null);
  PLACES.forEach((p) => {
    PLACE_MAP[p.place_id] = p;
  });

  function getPlace(id) {
    return id ? PLACE_MAP[id] || null : null;
  }

  function isClosedOnDay(place, dayKey) {
    return Array.isArray(place.closed_days) && place.closed_days.includes(dayKey);
  }

  function isPartialClosedOnDay(place, dayKey) {
    return Array.isArray(place.partial_closed_days) && place.partial_closed_days.includes(dayKey);
  }

  // Finds best rain backup that is actually OPEN on dayKey (if primary backup is closed, follow its closed_alt_id)
  function resolveRainBackup(place, dayKey) {
    if (!place.rain_backup_id) return null;
    const primary = getPlace(place.rain_backup_id);
    if (!primary) return null;
    if (!isClosedOnDay(primary, dayKey)) {
      return { place: primary, viaFallback: false };
    }
    if (primary.closed_alt_id) {
      const secondary = getPlace(primary.closed_alt_id);
      if (secondary && !isClosedOnDay(secondary, dayKey) && secondary.place_id !== place.place_id) {
        return { place: secondary, viaFallback: true, skipped: primary };
      }
    }
    return { place: primary, viaFallback: false, isClosed: true };
  }

  function resolveClosedAlt(place, dayKey) {
    if (!place.closed_alt_id) return null;
    const alt = getPlace(place.closed_alt_id);
    if (!alt) return null;
    if (!isClosedOnDay(alt, dayKey)) return alt;
    // Try one more hop
    if (alt.closed_alt_id) {
      const next = getPlace(alt.closed_alt_id);
      if (next && !isClosedOnDay(next, dayKey)) return next;
    }
    return alt;
  }

  // Compute complete reasoning profile for one place given current user context
  function evaluatePlace(place, ctx) {
    const { travelerMode, visitDay, rainMode, weather, transport } = ctx;
    const closed = isClosedOnDay(place, visitDay);
    const partialClosed = isPartialClosedOnDay(place, visitDay);
    const isOutdoor = place.indoor_type === 'Outdoor_戶外';
    const isSemi = place.indoor_type === 'Semi_半室內遮雨';
    const isIndoor = place.indoor_type === 'Indoor_室內';

    const rainProb = weather ? weather.rainProb : 0;
    const heavyRain = rainProb >= 70 || weather?.scenario === 'heavy_rain';
    const lightRain = rainProb >= 30 && !heavyRain;

    const customsAlert = travelerMode === 'Foreign_FIT' && place.customs_restricted;
    const scooterHazard =
      transport === 'scooter' &&
      (heavyRain || rainMode) &&
      (place.scooter_rain_risk === '高' || place.scooter_rain_risk === '中');

    const rainBackupRes = resolveRainBackup(place, visitDay);
    const closedAlt = resolveClosedAlt(place, visitDay);
    const profileRule = place.profiles[travelerMode] || place.profiles.Taiwan_FIT;
    const modeNoteOnlyTaiwan = travelerMode === 'Foreign_FIT' && !place.profiles.Foreign_FIT;

    const shouldSuggestRainSwap =
      (rainMode || heavyRain || lightRain) && isOutdoor && rainBackupRes && !rainBackupRes.isClosed;

    const reasons = [];
    if (closed) {
      reasons.push({
        type: 'danger',
        zh: `依知識圖譜規則，此據點於${DAYS.find((d) => d.key === visitDay)?.labelZh || ''}公休。`,
        en: `Closed on ${DAYS.find((d) => d.key === visitDay)?.labelEn || ''} per Knowledge Graph schedule.`
      });
    } else if (partialClosed) {
      reasons.push({
        type: 'warning',
        zh: '市場照常開放，但部分攤位可能公休。',
        en: 'Market is open, though several individual stalls rest today.'
      });
    }
    if (customsAlert) {
      reasons.push({
        type: 'customs',
        zh: '檢疫防呆啟動：含豬肉製品，嚴禁攜帶入境他國！僅限台灣旅途中享用，出境伴手禮請改選李鵠餅店。',
        en: 'Customs Guardrail: Contains pork products—strictly prohibited on international flights! Enjoy in Taiwan only; switch to Lee Ku Bakery for flights.'
      });
    }
    if (shouldSuggestRainSwap) {
      reasons.push({
        type: 'rain',
        zh: `戶外據點遇雨建議可切換室內備案「${rainBackupRes.place.name_zh}」${rainBackupRes.viaFallback ? `（原備案「${rainBackupRes.skipped.name_zh}」今日公休）` : ''}。`,
        en: `Outdoor spot in rainy weather—indoor backup "${rainBackupRes.place.name_en}" available${rainBackupRes.viaFallback ? ` (primary "${rainBackupRes.skipped.name_en}" is closed today)` : ''}.`
      });
    }
    if (scooterHazard) {
      reasons.push({
        type: 'scooter',
        zh: place.scooter_rain_risk === '高'
          ? '大雨／強風警示：濱海路段風雨強且視線差，強烈不建議騎機車前往，建議改搭 101/103/T99 公車或汽車。'
          : '騎車雨天提醒：港邊道路濕滑，請放慢車速或改搭大眾運輸。',
        en: place.scooter_rain_risk === '高'
          ? 'Heavy rain wind warning: coastal exposure makes scooters hazardous. Prefer Bus 101/103/T99 or car.'
          : 'Wet harbor roads: reduce speed or consider transit.'
      });
    }
    if (transport === 'car' && place.narrow_alley) {
      reasons.push({
        type: 'info',
        zh: `窄巷禁停汽車，請直接導航至「${place.parking_node}」後步行前往。`,
        en: `Narrow alley—avoid driving in. Navigate directly to "${window.KEELUNG_DATA.PARKING_INFO[place.parking_node]?.en || place.parking_node}" and walk.`
      });
    }
    if (travelerMode === 'Foreign_FIT' && (transport === 'car' || transport === 'scooter')) {
      reasons.push({
        type: 'info',
        zh: '跨國駕照提醒：外國旅客在台自駕或租機車，須持有效國際駕照（IDP）。',
        en: 'IDP Reminder: Foreign travelers driving or riding in Taiwan must carry a valid International Driving Permit.'
      });
    }
    if (isIndoor && (rainMode || heavyRain || lightRain) && !closed) {
      reasons.push({
        type: 'safe',
        zh: '全室內避雨友善，雨天依然能輕鬆體驗。',
        en: 'Fully indoor & rain-safe—great stop even during heavy showers.'
      });
    }

    return {
      closed,
      partialClosed,
      isOutdoor,
      isSemi,
      isIndoor,
      customsAlert,
      scooterHazard,
      shouldSuggestRainSwap,
      rainBackup: rainBackupRes ? rainBackupRes.place : null,
      rainBackupViaFallback: rainBackupRes ? !!rainBackupRes.viaFallback : false,
      rainBackupSkipped: rainBackupRes ? rainBackupRes.skipped || null : null,
      closedAlt,
      profileRule,
      modeNoteOnlyTaiwan,
      reasons
    };
  }

  // Adapt a preset template cleanly to the user's current context (mode + day + rainMode)
  function buildAdaptedPreset(preset, ctx) {
    const changes = [];
    const seenInDay = new Set();
    const adaptedDays = preset.days.map((d) => {
      seenInDay.clear();
      const ids = [];
      d.ids.forEach((rawId) => {
        let p = getPlace(rawId);
        if (!p) return;

        // 1. Customs guardrail for Foreign_FIT
        if (ctx.travelerMode === 'Foreign_FIT' && p.customs_restricted && p.closed_alt_id) {
          const alt = getPlace(p.closed_alt_id);
          if (alt) {
            changes.push({
              zh: `檢疫防呆：已將「${p.name_zh}」自動替換為可安心帶上飛機的「${alt.name_zh}」`,
              en: `Customs guardrail: swapped "${p.name_en}" → flight-safe "${alt.name_en}"`
            });
            p = alt;
          }
        }

        // 2. Closed-day alternative
        if (isClosedOnDay(p, ctx.visitDay)) {
          const alt = resolveClosedAlt(p, ctx.visitDay);
          if (alt && !isClosedOnDay(alt, ctx.visitDay)) {
            changes.push({
              zh: `公休避雷：因所選日期休館/公休，已將「${p.name_zh}」替換為「${alt.name_zh}」`,
              en: `Closure swap: "${p.name_en}" closed → "${alt.name_en}"`
            });
            p = alt;
          }
        }

        // 3. Full Rain Mode swap for outdoor stops
        if (ctx.rainMode && p.indoor_type === 'Outdoor_戶外') {
          const res = resolveRainBackup(p, ctx.visitDay);
          if (res && res.place && !res.isClosed) {
            changes.push({
              zh: `雨都模式：已將戶外「${p.name_zh}」替換為室內備案「${res.place.name_zh}」`,
              en: `Rain mode: outdoor "${p.name_en}" → indoor "${res.place.name_en}"`
            });
            p = res.place;
          }
        }

        if (!seenInDay.has(p.place_id)) {
          seenInDay.add(p.place_id);
          ids.push(p.place_id);
        }
      });
      return {
        dayLabelZh: d.dayLabelZh,
        dayLabelEn: d.dayLabelEn,
        ids
      };
    });

    return { days: adaptedDays, changes };
  }

  function formatItineraryText(days, ctx) {
    const isZh = ctx.lang === 'zh';
    const dayObj = DAYS.find((d) => d.key === ctx.visitDay);
    const modeStr = ctx.travelerMode === 'Foreign_FIT'
      ? (isZh ? '外國／郵輪自由行' : 'Foreign / Cruise FIT')
      : (isZh ? '台灣自由行' : 'Taiwan Local FIT');
    const transStr = ctx.transport === 'transit'
      ? (isZh ? '大眾運輸' : 'Public Transit')
      : ctx.transport === 'car'
        ? (isZh ? '汽車自駕' : 'Car Driving')
        : (isZh ? '騎乘機車' : 'Scooter');

    const lines = [];
    lines.push(isZh ? 'KeelungGo・雨都智行｜個人化基隆行程' : 'KeelungGo · Smart Rain-City Itinerary');
    lines.push(
      isZh
        ? `條件：${modeStr} ｜ 造訪日：${dayObj?.labelZh} ｜ 交通：${transStr} ｜ ${ctx.rainMode ? '全雨都模式 ON' : '一般模式'}`
        : `Settings: ${modeStr} | Day: ${dayObj?.labelEn} | Transport: ${transStr} | ${ctx.rainMode ? 'Full Rain Mode ON' : 'Standard Mode'}`
    );
    lines.push('────────────────────────');
    days.forEach((d) => {
      lines.push('');
      lines.push(`【${isZh ? d.dayLabelZh : d.dayLabelEn}】`);
      d.ids.forEach((id, idx) => {
        const p = getPlace(id);
        if (!p) return;
        const ev = evaluatePlace(p, ctx);
        const tags = [];
        if (ev.closed) tags.push(isZh ? '今日公休' : 'CLOSED');
        if (ev.customsAlert) tags.push(isZh ? '禁止帶出境' : 'NO EXPORT');
        if (p.indoor_type === 'Indoor_室內') tags.push(isZh ? '室內' : 'Indoor');
        const transportNote = ctx.transport === 'car'
          ? `${isZh ? '停車' : 'Parking'}: ${isZh ? p.parking_node : (window.KEELUNG_DATA.PARKING_INFO[p.parking_node]?.en || p.parking_node)}`
          : `${isZh ? '交通' : 'Transit'}: ${isZh ? p.bus_routes_zh : p.bus_routes_en}`;
        lines.push(`${idx + 1}. ${isZh ? p.name_zh : p.name_en} (${p.stay_min} min) ${tags.length ? `[${tags.join(', ')}]` : ''}`);
        lines.push(`   ${transportNote}`);
      });
    });
    lines.push('');
    lines.push(isZh ? '※ 實際營業時間、票價與海關檢疫規範請依官方最新公告為準。' : '※ Please verify official opening hours, ticket prices & customs rules before travel.');
    return lines.join('\n');
  }

  const I18N = {
    zh: {
      brandTitle: 'KeelungGo',
      brandSub: '雨都智行',
      brandTag: '會看天、懂在地、零幻覺的基隆旅遊決策平台',
      tabExplore: '探索據點',
      tabItinerary: '我的行程',
      modeTaiwan: '台灣自由行',
      modeForeign: '外國／郵輪',
      modeLabel: '旅客模式',
      langLabel: '語言',
      dayLabel: '造訪星期',
      weatherLabel: '天氣感官',
      liveWeather: '即時 Live',
      simSunny: '晴天 10%',
      simLight: '小雨 45%',
      simHeavy: '大雨 90%',
      rainModeOn: '已啟用全雨都模式',
      rainModeOff: '一鍵切換全雨都模式',
      rainModeHint: '不強制覆蓋行程，您仍可單點自由切換備案',
      transportLabel: '交通方式',
      transit: '大眾運輸',
      car: '汽車自駕',
      scooter: '騎乘機車',
      openCount: '營業',
      closedCount: '公休',
      searchPlaceholder: '搜尋景點、小吃、伴手禮、公車路線...',
      allZones: '全部區域',
      allCategories: '全部類型',
      onlyOpen: '僅顯示營業中',
      onlyIndoor: '僅顯示室內／遮雨',
      resetFilters: '重設篩選',
      swapRain: '切換室內備案',
      swapClosed: '改去營業替代點',
      swapCustoms: '改換李鵠餅店（可過海關）',
      addItinerary: '加入行程',
      inItinerary: '已在行程中',
      removeItinerary: '移出行程',
      viewDetails: '詳情與推理',
      openNow: '今日營業',
      closedToday: '今日公休',
      partialClosed: '部分攤位休',
      customsDanger: '檢疫警示・勿帶出境',
      customsSafe: '可安心帶上飛機',
      idpReminderTitle: '跨國駕照（IDP）提醒',
      idpReminderDesc: '外國旅客在台自駕汽車或租騎機車，請務必備妥有效國際駕照（IDP）與護照正本。',
      scooterHeavyTitle: '大雨騎乘機車安全警示',
      scooterHeavyDesc: '目前降雨機率偏高或為大雨警報，正濱漁港與和平島等濱海路段風強視線差，強烈建議改搭 101 / 103 / T99 公車或汽車。',
      mondayTipTitle: '週一智慧排程提示',
      mondayTipDesc: '基隆今日有 8 處博物館與老店公休（海科館、潮境、陽明館、孝三大腸圈、大王肉脯店等）。下方已標示替代動線；若行程彈性，建議週三至週日造訪最完整。',
      wedTipTitle: '週三公休提醒',
      wedTipDesc: '「天一香肉羹順（廟口 31 攤）」週三公休，建議改選「天盛舖營養三明治」或「天天鮮排骨飯」。',
      thuTipTitle: '週四公休提醒',
      thuTipDesc: '「圖們咖啡 tuman café」週四公休，東岸遇雨建議留意其他避雨選項或回到「三奇壹號咖啡館」。',
      tueTipTitle: '週二公休提醒',
      tueTipDesc: '「官邸作客 Commander Cafe」週二公休，仁愛市場部分攤位亦可能休息。',
      bestDayBadge: '最佳造訪日（週三–週日體驗最完整）',
      foreignCustomsBannerTitle: '海關檢疫保護已啟動',
      foreignCustomsBannerDesc: '已針對「大王肉脯店」標記豬肉製品禁帶出境警示，並優先推薦可安心攜帶的百年「李鵠餅店」鳳梨酥。',
      rainAdviceLight: '預報小雨機率約 {prob}%：建議隨身帶傘，騎樓與遮雨棚巷弄仍可散步；想全面避雨可點右側按鈕。',
      rainAdviceHeavy: '預報強降雨機率約 {prob}%：強烈建議攜帶雨具或啟用全雨都模式，享受基隆室內博物館、市場與老宅咖啡！',
      rainAdviceClear: '目前天氣晴朗乾爽（降雨機率約 {prob}%），非常適合和平島、正濱漁港與海洋廣場散步拍照！',
      mapLegendA: 'A 區步行圈',
      mapLegendM: '中繼點',
      mapLegendB: 'B 區東岸',
      mapLegendClosed: '公休',
      mapLegendRain: '雨備連線',
      mapLegendAlt: '公休替代',
      mapFitAll: '全基隆',
      mapFitA: 'A 區',
      mapFitB: 'B 區',
      presetHeading: '一鍵套用智慧推薦範本',
      presetSub: '套用時會自動依您選擇的「旅客模式、造訪星期、雨都模式」避開公休與檢疫雷區',
      applyPreset: '套用此範本',
      healthCheck: '行程即時健檢',
      fixAllRain: '一鍵將戶外替換為雨備',
      fixAllClosed: '一鍵將公休替換為替代點',
      fixAllCustoms: '一鍵將禁帶肉品換成李鵠餅店',
      exportCopy: '複製行程文字',
      exportJson: '匯出 JSON',
      exportPrint: '列印／存成 PDF',
      clearItinerary: '清空行程',
      copied: '已複製到剪貼簿！',
      emptyItinerary: '目前行程還是空的，點擊上方範本或回「探索據點」加入喜歡的景點吧！',
      totalStops: '站',
      estTime: '預估停留',
      minutes: '分鐘',
      busNeeded: '需搭乘公車',
      parkingNeeded: '建議停車場',
      ontologyWhy: 'Ontology 決策推理說明',
      backupLinks: '關聯替代動線',
      rainBackupLabel: '雨備替代（rain_backup_id）',
      closedAltLabel: '公休替代（closed_alt_id）',
      openGmaps: '在 Google 地圖開啟導航',
      close: '關閉',
      footerDisclaimer: '資料說明：部分評分、門票區間、公車到站與剩餘車位僅供參考（填入 Google API 可同步即時評分與路線時間）；實際營業、票價與海關檢疫規範請依官方最新公告為準。',
      noResults: '找不到符合條件的據點，試試重設篩選條件。',
      offlineMapNote: '若地圖圖磚暫時無法載入（離線環境），仍可正常瀏覽左側清單、決策推理與行程規劃。',
      busEtaSample: '約 {m} 分後',
      parkingSpacesSample: '約剩 {n} 格',
      dataSourceLive: 'Open-Meteo 即時',
      dataSourceGoogle: 'Google Weather 即時',
      dataSourceCwa: '氣象署 F-D0047-049',
      dataSourceSim: '模擬情境（Demo）',
      dataSourceFallback: '離線備援模擬（Demo）',
      cwaApiBtn: 'API 設定',
      cwaModalTitle: '即時 API 設定（Google / 氣象署）',
      cwaModalDesc: '支援 Google Weather / Places / Routes API 與中央氣象署 F-D0047-049（仁愛區／中正區）。金鑰僅儲存在您自己的瀏覽器 localStorage，絕不會寫入程式碼；未設定時自動採用免費 Open-Meteo。',
      googleKeyPlaceholder: '貼上 Google API 金鑰（AIza...）',
      googleTestBtn: '測試並儲存 Google API',
      googleClearBtn: '清除 Google 金鑰',
      googleSyncRatingsBtn: '同步 20 據點真實 Google 評分',
      googleConnected: '已成功連線 Google Weather API！',
      cwaKeyPlaceholder: '貼上 CWA-XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX',
      cwaTestBtn: '儲存並連線氣象署',
      cwaClearBtn: '清除氣象署金鑰',
      cwaGetKeyLink: '前往氣象署開放資料平台免費申請金鑰',
      cwaConnected: '已成功連線官方氣象署 F-D0047-049！',
      districtLabel: '分區預報',
      modeOnlyTaiwanTip: '此店為「台灣深度在地推薦」，無雙語菜單但仍可自由加入行程。',
      weatherRefresh: '重新抓取',
      dayPrefix: '第',
      daySuffix: '天'
    },
    en: {
      brandTitle: 'KeelungGo',
      brandSub: 'Rain-City Smart Travel',
      brandTag: 'Weather-aware, locally grounded, zero-hallucination Keelung trip planner',
      tabExplore: 'Explore (20)',
      tabItinerary: 'My Itinerary',
      modeTaiwan: 'Taiwan FIT',
      modeForeign: 'Foreign / Cruise',
      modeLabel: 'Traveler Mode',
      langLabel: 'Language',
      dayLabel: 'Visit Day',
      weatherLabel: 'Weather Sense',
      liveWeather: 'Live API',
      simSunny: 'Sunny 10%',
      simLight: 'Light Rain 45%',
      simHeavy: 'Heavy Rain 90%',
      rainModeOn: 'Full Rain Mode ON',
      rainModeOff: 'Switch to Full Rain Mode',
      rainModeHint: 'Never forces changes—you can always swap individual stops too',
      transportLabel: 'Transport',
      transit: 'Public Transit',
      car: 'Car Driving',
      scooter: 'Scooter',
      openCount: 'Open',
      closedCount: 'Closed',
      searchPlaceholder: 'Search spots, food, souvenirs, bus routes...',
      allZones: 'All Zones',
      allCategories: 'All Types',
      onlyOpen: 'Open only',
      onlyIndoor: 'Indoor / Covered only',
      resetFilters: 'Reset filters',
      swapRain: 'Swap to indoor backup',
      swapClosed: 'Swap to open alt',
      swapCustoms: 'Swap to Lee Ku Bakery (Flight-safe)',
      addItinerary: 'Add to trip',
      inItinerary: 'In itinerary',
      removeItinerary: 'Remove',
      viewDetails: 'Details & Logic',
      openNow: 'Open today',
      closedToday: 'Closed today',
      partialClosed: 'Some stalls closed',
      customsDanger: 'Customs Alert · No Export',
      customsSafe: 'Flight-safe souvenir',
      idpReminderTitle: 'International Driving Permit (IDP) Reminder',
      idpReminderDesc: 'Foreign visitors driving a car or renting a scooter in Taiwan must carry a valid IDP and passport.',
      scooterHeavyTitle: 'Heavy Rain Scooter Safety Alert',
      scooterHeavyDesc: 'High rain probability or storm simulation active. Coastal roads to Zhengbin & Heping Island have strong winds and poor visibility—prefer Bus 101/103/T99 or car.',
      mondayTipTitle: 'Monday Smart Scheduling Tip',
      mondayTipDesc: '8 museums & heritage shops are closed on Mondays (NMMST, iOcean, YM Museum, Xiaosan Sausage, Dawang Pork Floss, etc.). Alternatives are highlighted below; Wed–Sun offers the fullest experience.',
      wedTipTitle: 'Wednesday Closure Note',
      wedTipDesc: 'Tianyixiang (Miaokou #31) is closed Wednesdays—consider Tianshengpu (#58) or Tiantianxian Pork Chop Rice.',
      thuTipTitle: 'Thursday Closure Note',
      thuTipDesc: 'Tuman Café is closed Thursdays—consider Senki Coffee & Mille-Crepe downtown for a dry break.',
      tueTipTitle: 'Tuesday Closure Note',
      tueTipDesc: 'Commander Cafe is closed Tuesdays, and some Ren\'ai Market stalls also rest.',
      bestDayBadge: 'Best days to visit (Wed–Sun full experience)',
      foreignCustomsBannerTitle: 'Customs Quarantine Protection Active',
      foreignCustomsBannerDesc: 'Dawang Pork Floss is flagged against international flight export; Lee Ku Bakery pineapple cakes are prioritized as flight-safe.',
      rainAdviceLight: 'Light rain probability ~{prob}%: bring an umbrella. Covered arcades stay pleasant, or click right for full indoor backups.',
      rainAdviceHeavy: 'Heavy rain probability ~{prob}%: umbrella recommended. Consider toggling Full Rain Mode for museums, markets & cafés!',
      rainAdviceClear: 'Clear & comfortable (~{prob}% rain chance)—ideal for Heping Island, Zhengbin Color Houses & Ocean Plaza!',
      mapLegendA: 'Zone A Walk',
      mapLegendM: 'Relay',
      mapLegendB: 'Zone B Coast',
      mapLegendClosed: 'Closed',
      mapLegendRain: 'Rain Backup',
      mapLegendAlt: 'Closed Alt',
      mapFitAll: 'All Keelung',
      mapFitA: 'Zone A',
      mapFitB: 'Zone B',
      presetHeading: 'One-Click Smart Presets',
      presetSub: 'Automatically adapts to your Traveler Mode, Visit Day & Rain Mode to skip closures & customs traps',
      applyPreset: 'Apply Preset',
      healthCheck: 'Itinerary Health Check',
      fixAllRain: 'Swap all outdoor → indoor backups',
      fixAllClosed: 'Swap all closed → open alternatives',
      fixAllCustoms: 'Replace pork product → Lee Ku Bakery',
      exportCopy: 'Copy text summary',
      exportJson: 'Export JSON',
      exportPrint: 'Print / PDF',
      clearItinerary: 'Clear all',
      copied: 'Copied to clipboard!',
      emptyItinerary: 'Your itinerary is empty. Pick a preset above or explore the 20 Keelung spots to add stops!',
      totalStops: 'stops',
      estTime: 'Est. dwell',
      minutes: 'min',
      busNeeded: 'Buses needed',
      parkingNeeded: 'Recommended parking',
      ontologyWhy: 'Ontology Reasoning',
      backupLinks: 'Linked Backup Edges',
      rainBackupLabel: 'Rain backup (rain_backup_id)',
      closedAltLabel: 'Closed alternative (closed_alt_id)',
      openGmaps: 'Open Google Maps Directions',
      close: 'Close',
      footerDisclaimer: 'Note: Some ratings, ticket ranges, bus ETAs & parking counts are indicative (add a Google API key for live ratings & route times). Always verify official hours, fares & customs rules before travel.',
      noResults: 'No places match your filters. Try resetting filters.',
      offlineMapNote: 'If map tiles cannot load offline, the cards, ontology rules, and itinerary planner still work fully.',
      busEtaSample: '~{m} min',
      parkingSpacesSample: '~{n} open',
      dataSourceLive: 'Open-Meteo Live',
      dataSourceGoogle: 'Google Weather Live',
      dataSourceCwa: 'CWA F-D0047-049',
      dataSourceSim: 'Simulation (Demo)',
      dataSourceFallback: 'Offline Fallback (Demo)',
      cwaApiBtn: 'API Setup',
      cwaModalTitle: 'Live API Setup (Google / CWA)',
      cwaModalDesc: 'Supports Google Weather / Places / Routes APIs and Taiwan CWA F-D0047-049 (Ren\'ai / Zhongzheng). Keys stay strictly in your browser localStorage and are never hardcoded; Open-Meteo works automatically with no key.',
      googleKeyPlaceholder: 'Paste Google API key (AIza...)',
      googleTestBtn: 'Test & Save Google API',
      googleClearBtn: 'Clear Google Key',
      googleSyncRatingsBtn: 'Sync 20 Real Google Ratings',
      googleConnected: 'Connected to Google Weather API!',
      cwaKeyPlaceholder: 'Paste CWA-XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX',
      cwaTestBtn: 'Save & Connect CWA',
      cwaClearBtn: 'Clear CWA Key',
      cwaGetKeyLink: 'Get a free key at opendata.cwa.gov.tw',
      cwaConnected: 'Connected to official CWA F-D0047-049!',
      districtLabel: 'District',
      modeOnlyTaiwanTip: 'Local deep-cut gem (no English menu yet), still welcome in your itinerary.',
      weatherRefresh: 'Refresh',
      dayPrefix: 'Day ',
      daySuffix: ''
    }
  };

  window.KEELUNG_ONTOLOGY = {
    getPlace,
    isClosedOnDay,
    isPartialClosedOnDay,
    resolveRainBackup,
    resolveClosedAlt,
    evaluatePlace,
    buildAdaptedPreset,
    formatItineraryText,
    I18N
  };
})();
