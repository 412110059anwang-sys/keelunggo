// KeelungGo・旅遊小天才 — Zero-Hallucination Ontology Chatbox Engine
// Answers traveler questions accurately using live Keelung context + 19-place Knowledge Graph (zero hallucinations!).
(function () {
  const { PLACES, DAYS, ZONE_META, PARKING_INFO, INDOOR_META } = window.KEELUNG_DATA;
  const { getPlace, isClosedOnDay, evaluatePlace } = window.KEELUNG_ONTOLOGY;

  // Aliases for natural spot matching in Chinese & English
  const SPOT_KEYWORDS = [
    { id: 'KL_01', keys: ['海洋廣場', 'ocean plaza', '郵輪港', '看大船', '老鷹'] },
    { id: 'KL_02', keys: ['陽明', 'ym museum', '海洋文化藝術館'] },
    { id: 'KL_03', keys: ['基隆塔', 'keelung tower', '起重機'] },
    { id: 'KL_04', keys: ['委託行', 'commission', '舶來品'] },
    { id: 'KL_05', keys: ['正濱', '彩色屋', 'zhengbin', 'color house'] },
    { id: 'KL_06', keys: ['和平島', 'heping', 'geopark', '奇岩', '海水泳池'] },
    { id: 'KL_07', keys: ['海科館', '海洋科技博物館', 'nmmst', '8k'] },
    { id: 'KL_08', keys: ['潮境', 'iocean', '智能海洋館', '八斗子', '水族'] },
    { id: 'KL_09', keys: ['仁愛市場', 'ren\'ai', 'renai', '生魚片', '壽司', '二樓'] },
    { id: 'KL_10', keys: ['孝三', '大腸圈', 'xiaosan', '米腸', '黑白切'] },
    { id: 'KL_11', keys: ['天天鮮', '排骨飯', 'tiantianxian', '半熟蛋', '蝦仁飯'] },
    { id: 'KL_12', keys: ['天一香', '肉羹順', '31攤', '滷肉飯', 'tianyixiang', '一套'] },
    { id: 'KL_13', keys: ['天盛舖', '營養三明治', '58攤', 'tianshengpu'] },
    { id: 'KL_14', keys: ['marucorner', '丸角', '甜不辣', '香腸三明治'] },
    { id: 'KL_15', keys: ['三奇', 'senki', '築甜', '千層', '漁船'] },
    { id: 'KL_16', keys: ['圖們', 'tuman', '無水咖哩'] },
    { id: 'KL_17', keys: ['官邸作客', 'commander', '要塞司令', '日式老宅', '關東煮'] },
    { id: 'KL_18', keys: ['大王', '肉脯', '肉鬆', '肉乾', 'dawang', 'pork floss', 'jerky'] },
    { id: 'KL_19', keys: ['李鵠', 'lee ku', '鳳梨酥', '綠豆沙餅', 'pineapple cake'] },
    { id: 'KL_20', keys: ['連珍', 'lenjen', 'lien chen', '芋泥球', '雪露', 'taro ball', '芋泥'] }
  ];

  function findMentionedSpots(text) {
    const lower = text.toLowerCase();
    const ids = [];
    SPOT_KEYWORDS.forEach((entry) => {
      if (entry.keys.some((k) => lower.includes(k))) ids.push(entry.id);
    });
    return ids.map((id) => getPlace(id)).filter(Boolean);
  }

  function answerQuestion(rawText, ctx, itineraryDays) {
    const q = (rawText || '').trim();
    const lower = q.toLowerCase();
    const isZh = ctx.lang === 'zh';
    const dayObj = DAYS.find((d) => d.key === ctx.visitDay);
    const dayLabel = isZh ? dayObj?.labelZh : dayObj?.labelEn;

    if (!q) {
      return {
        text: isZh
          ? '嗨～我是「旅遊小天才」☕ 你可以問我下雨去哪、週一公休、肉鬆能不能帶出境、交通停車，或讓我幫你健檢行程！'
          : 'Hi! I am your Travel Genius ☕ Ask me about rainy-day spots, Monday closures, customs rules for pork floss, buses/parking, or itinerary checks!',
        actions: []
      };
    }

    // 1. Customs / Souvenir / Pork floss question
    if (/(肉鬆|肉乾|肉脯|海關|檢疫|出境|飛機|伴手禮|pork|floss|jerky|customs|flight|souvenir|airport|gift)/.test(lower)) {
      const dawang = getPlace('KL_18');
      const dawangClosed = isClosedOnDay(dawang, ctx.visitDay);
      if (isZh) {
        return {
          text:
            `🛂 伴手禮與海關檢疫提醒：\n\n` +
            `• 【大王肉脯店（KL_18）】現炒肉鬆與肉乾非常好吃，但含豬肉製品「嚴禁攜帶入境他國」！${ctx.travelerMode === 'Foreign_FIT' ? '您目前在「外國／郵輪」模式，僅限在台灣旅途中享用。' : '台灣旅客推薦順路仁愛市場採買。'}${dawangClosed ? `（注意：${dayLabel}公休！）` : ''}\n\n` +
            `• 【連珍糕餅店（KL_20）】百年芋泥球、雪露每日營業（08:00–21:00），無肉製品，但屬**冷藏鮮品**建議旅途中當日享用！\n\n` +
            `• 【李鵠餅店（KL_19）】百年鳳梨酥與綠豆沙餅，常溫好保存、無肉製品、每日營業（08:30–20:45），最適合安心帶上飛機！`,
          actions: [
            { label: '檢視李鵠餅店', type: 'open_detail', placeId: 'KL_19' },
            { label: '檢視連珍糕餅店', type: 'open_detail', placeId: 'KL_20' },
            { label: '檢視大王肉脯店', type: 'open_detail', placeId: 'KL_18' }
          ]
        };
      }
      return {
        text:
          `🛂 Souvenir & Customs Guardrail:\n\n` +
          `• **Dawang Pork Floss (KL_18)** is amazing locally, but contains pork — **strictly prohibited on international flights!** Enjoy inside Taiwan only${dawangClosed ? ` (note: closed on ${dayLabel})` : ''}.\n\n` +
          `• **Lien Chen Pastry (KL_20)** taro balls & snow-dew are open daily (08:00–21:00) and meat-free, but **chilled & perishable** — best enjoyed during your trip!\n\n` +
          `• **Lee Ku Bakery (KL_19)** pineapple cakes & mung bean pastries are shelf-stable, meat-free, open daily (08:30–20:45), and **customs-safe** for flights!`,
        actions: [
          { label: 'View Lee Ku Bakery', type: 'open_detail', placeId: 'KL_19' },
          { label: 'View Lien Chen Pastry', type: 'open_detail', placeId: 'KL_20' },
          { label: 'View Dawang Pork Floss', type: 'open_detail', placeId: 'KL_18' }
        ]
      };
    }

    // 2. Itinerary Health Check
    if (/(健檢|檢查行程|我的行程|目前行程|check|review|my trip|itinerary status)/.test(lower)) {
      const ids = [];
      itineraryDays.forEach((d) => d.ids.forEach((id) => ids.push(id)));
      if (!ids.length) {
        return {
          text: isZh
            ? '你目前的行程還是空的喔！我可以先幫你一鍵套用最適合的範本：'
            : 'Your itinerary is empty right now! Want me to load a smart preset for you?',
          actions: [
            { label: isZh ? '套用郵輪 6–8 小時' : 'Apply Cruise 6–8h', type: 'apply_preset', presetId: 'cruise_6_8h' },
            { label: isZh ? '套用 1 日美食快閃' : 'Apply 1-Day Flash', type: 'apply_preset', presetId: 'oneday_flash' }
          ]
        };
      }
      const closed = [];
      const outdoor = [];
      const customs = [];
      let totalMin = 0;
      ids.forEach((id) => {
        const p = getPlace(id);
        if (!p) return;
        const ev = evaluatePlace(p, ctx);
        totalMin += p.stay_min;
        if (ev.closed) closed.push(isZh ? p.name_zh : p.name_en);
        if (ev.isOutdoor) outdoor.push(isZh ? p.name_zh : p.name_en);
        if (ev.customsAlert) customs.push(isZh ? p.name_zh : p.name_en);
      });
      if (isZh) {
        return {
          text:
            `🩺 幫你健檢完成（${dayLabel}｜共 ${ids.length} 站｜預估停留 ${totalMin} 分鐘）：\n` +
            `• 公休衝突：${closed.length ? `⚠️ ${closed.join('、')}` : '✅ 無'}\n` +
            `• 戶外據點：${outdoor.length ? `${outdoor.join('、')}（降雨機率 ${ctx.weather.rainProb}%）` : '✅ 全為室內／遮雨'}\n` +
            `• 檢疫警示：${customs.length ? `🚨 ${customs.join('、')}（請勿帶出境）` : '✅ 無違禁風險'}`,
          actions: [
            { label: '前往「我的行程」調整', type: 'go_tab', tab: 'itinerary' },
            ...(outdoor.length ? [{ label: '開啟全雨都模式', type: 'enable_rain' }] : [])
          ]
        };
      }
      return {
        text:
          `🩺 Itinerary Health Check (${dayLabel} | ${ids.length} stops | ~${totalMin} min):\n` +
          `• Closed conflicts: ${closed.length ? `⚠️ ${closed.join(', ')}` : '✅ None'}\n` +
          `• Outdoor stops: ${outdoor.length ? `${outdoor.join(', ')} (rain ${ctx.weather.rainProb}%)` : '✅ All indoor/covered'}\n` +
          `• Customs alerts: ${customs.length ? `🚨 ${customs.join(', ')}` : '✅ Safe'}`,
        actions: [
          { label: 'Open My Itinerary', type: 'go_tab', tab: 'itinerary' },
          ...(outdoor.length ? [{ label: 'Enable Rain Mode', type: 'enable_rain' }] : [])
        ]
      };
    }

    // 3. Specific Place Lookup (if user mentions any of the 19 spots)
    const mentioned = findMentionedSpots(q);
    if (mentioned.length > 0 && !/(怎麼去|公車|停車|bus|park|route)/.test(lower)) {
      const p = mentioned[0];
      const ev = evaluatePlace(p, ctx);
      const indoor = INDOOR_META[p.indoor_type];
      const zone = ZONE_META[p.zone_cluster];
      if (isZh) {
        return {
          text:
            `📍 ${p.name_zh}（${p.place_id}）\n` +
            `• 分區：${zone.labelZh}｜${indoor.zh}｜${ev.closed ? `⚠️ ${dayLabel}公休` : `✅ ${dayLabel}營業`}\n` +
            `• 時間：${p.opening_hours_zh}\n` +
            `• 交通：${p.bus_routes_zh}／停車：${p.parking_node}\n` +
            `• 無障礙：${p.elevator_friendly}\n` +
            `• 特色：${p.short_desc_zh}` +
            (ev.customsAlert ? `\n🚨 檢疫警示：含豬肉製品，千萬別帶上飛機！` : '') +
            (ev.rainBackup ? `\n☔ 雨備替代：${ev.rainBackup.name_zh}` : ''),
          actions: [
            { label: '打開詳情與推理', type: 'open_detail', placeId: p.place_id },
            { label: '加入行程', type: 'add_trip', placeId: p.place_id },
            ...(ev.rainBackup ? [{ label: `看雨備：${ev.rainBackup.name_zh}`, type: 'open_detail', placeId: ev.rainBackup.place_id }] : [])
          ]
        };
      }
      return {
        text:
          `📍 ${p.name_en} (${p.place_id})\n` +
          `• Zone: ${zone.labelEn} | ${indoor.en} | ${ev.closed ? `⚠️ Closed ${dayLabel}` : `✅ Open ${dayLabel}`}\n` +
          `• Hours: ${p.opening_hours_en}\n` +
          `• Access: ${p.bus_routes_en} | Parking: ${PARKING_INFO[p.parking_node]?.en || p.parking_node}\n` +
          `• Accessibility: ${p.elevator_friendly_en}\n` +
          `• Highlight: ${p.short_desc_en}` +
          (ev.customsAlert ? `\n🚨 Customs: Pork product — do NOT take on international flights!` : '') +
          (ev.rainBackup ? `\n☔ Rain backup: ${ev.rainBackup.name_en}` : ''),
        actions: [
          { label: 'Open Details', type: 'open_detail', placeId: p.place_id },
          { label: 'Add to Trip', type: 'add_trip', placeId: p.place_id }
        ]
      };
    }

    // 4. Rain / Weather / Indoor Backup recommendations
    if (/(下雨|雨天|雨備|室內|避雨|天氣|颱風|躲雨|帶傘|rain|indoor|weather|umbrella|wet|storm)/.test(lower)) {
      const openIndoors = PLACES.filter((p) => p.indoor_type === 'Indoor_室內' && !isClosedOnDay(p, ctx.visitDay));
      const zoneA = openIndoors.filter((p) => p.zone_cluster === 'A_市區步行圈').slice(0, 4);
      const zoneB = openIndoors.filter((p) => p.zone_cluster !== 'A_市區步行圈').slice(0, 3);
      if (isZh) {
        return {
          text:
            `🌧️ 目前氣象：${ctx.weather.conditionZh}（${ctx.weather.temp}°C、降雨機率 ${ctx.weather.rainProb}%）。\n` +
            `為你篩選出【${dayLabel}確定營業】的全室內避雨首選：\n\n` +
            `• A 區市區步行圈：${zoneA.map((p) => p.name_zh).join('、')}\n` +
            `• B 區東岸濱海：${zoneB.length ? zoneB.map((p) => p.name_zh).join('、') : '今日多數休館，建議留在 A 區！'}\n\n` +
            `※ KeelungGo 不會強制覆蓋行程，你可以自由點下方按鈕切換全雨都模式～`,
          actions: [
            { label: ctx.rainMode ? '關閉全雨都模式' : '一鍵開啟全雨都模式', type: 'toggle_rain' },
            { label: '只看室內／遮雨', type: 'filter_indoor' }
          ]
        };
      }
      return {
        text:
          `🌧️ Weather: ${ctx.weather.conditionEn} (${ctx.weather.temp}°C, ${ctx.weather.rainProb}% rain chance).\n` +
          `Indoor spots confirmed **OPEN on ${dayLabel}**:\n\n` +
          `• Zone A Downtown: ${zoneA.map((p) => p.name_en).join(', ')}\n` +
          `• Zone B East Coast: ${zoneB.length ? zoneB.map((p) => p.name_en).join(', ') : 'Mostly closed today — stay in Zone A!'}\n\n` +
          `You stay in control—toggle Full Rain Mode anytime:`,
        actions: [
          { label: ctx.rainMode ? 'Turn Rain Mode OFF' : 'Enable Full Rain Mode', type: 'toggle_rain' },
          { label: 'Filter Indoor Only', type: 'filter_indoor' }
        ]
      };
    }

    // 5. Monday / Closure schedule
    if (/(週一|禮拜一|星期一|公休|休息|休館|有開|營業|monday|closed|open|hours)/.test(lower)) {
      const closedList = PLACES.filter((p) => isClosedOnDay(p, ctx.visitDay));
      const openList = PLACES.filter((p) => !isClosedOnDay(p, ctx.visitDay));
      if (isZh) {
        return {
          text:
            `📅 ${dayLabel}營業狀態（共 ${openList.length} 營業／${closedList.length} 公休）：\n` +
            `• 今日公休：${closedList.length ? closedList.map((p) => p.name_zh).join('、') : '全部營業中！'}\n` +
            `• 推薦營業亮點：${openList.slice(0, 5).map((p) => p.name_zh).join('、')} 等\n\n` +
            `💡 小秘訣：基隆博物館與老店集中週一休，若行程有彈性，【週三至週日】體驗最完整！`,
          actions: [
            { label: '只看今日營業據點', type: 'filter_open' },
            { label: '切到週六看看', type: 'set_day', dayKey: 6 }
          ]
        };
      }
      return {
        text:
          `📅 ${dayLabel} Schedule (${openList.length} open / ${closedList.length} closed):\n` +
          `• Closed today: ${closedList.length ? closedList.map((p) => p.name_en).join(', ') : 'Everything open!'}\n` +
          `• Open picks: ${openList.slice(0, 5).map((p) => p.name_en).join(', ')}\n\n` +
          `💡 Tip: Wed–Sun gives the fullest Keelung experience (8 spots rest on Mondays).`,
        actions: [
          { label: 'Show Open Only', type: 'filter_open' },
          { label: 'Preview Saturday', type: 'set_day', dayKey: 6 }
        ]
      };
    }

    // 6. Transport / Bus / Parking / Scooter / IDP
    if (/(交通|公車|開車|自駕|停車|機車|騎車|駕照|idp|怎麼去|轉乘|bus|car|park|drive|scooter|transit|route)/.test(lower)) {
      if (isZh) {
        return {
          text:
            `🚦 基隆交通與停車攻略：\n` +
            `• 大眾運輸：A 區 13 處全在步行 3–15 分內；往 B 區東岸請搭 **101、103、791 或台灣好行 T99**。\n` +
            `• 汽車自駕：孝三路與廟口窄巷難停，請直接導航至 **東岸地下、博愛地下、信二立體** 或東岸 **漁會正濱／區域探索館／潮境** 停車場。\n` +
            `• 騎乘機車：巷弄機動高，但遇大雨請注意正濱與和平島濱海強風視線。\n` +
            `• 外國旅客：租汽機車須攜帶有效 **國際駕照（IDP）**。`,
          actions: [
            { label: '切到「大眾運輸」', type: 'set_transport', transport: 'transit' },
            { label: '切到「汽車自駕」', type: 'set_transport', transport: 'car' },
            { label: '切到「騎乘機車」', type: 'set_transport', transport: 'scooter' }
          ]
        };
      }
      return {
        text:
          `🚦 Keelung Transport Guide:\n` +
          `• Public Transit: All 13 Zone A spots are walkable; take **Bus 101, 103, 791, or Shuttle T99** to Zone B East Coast.\n` +
          `• Car Driving: Skip narrow Miaokou/Xiaosan alleys — park at **East Coast, Bo-Ai, Xin-Er, Zhengbin, NMMST, or Chaojing** lots.\n` +
          `• Scooter: Watch coastal gusts & heavy rain warnings near Zhengbin & Heping Island.\n` +
          `• Foreign Visitors: Carry a valid **International Driving Permit (IDP)** when renting a car or scooter.`,
        actions: [
          { label: 'Public Transit', type: 'set_transport', transport: 'transit' },
          { label: 'Car Driving', type: 'set_transport', transport: 'car' },
          { label: 'Scooter', type: 'set_transport', transport: 'scooter' }
        ]
      };
    }

    // 7. Preset / Itinerary recommendation
    if (/(推薦|排程|行程|郵輪|一日遊|1日|兩天一夜|2天1夜|怎麼玩|cruise|plan|preset|recommend|1 day|2 day)/.test(lower)) {
      if (isZh) {
        return {
          text:
            `✨ 我已經為你準備好 3 套會「自動避開公休與海關雷區」的智慧行程：\n` +
            `• **郵輪靠岸 6–8 小時**：海洋廣場 → 基隆塔 → 正濱彩色屋 → 圖們咖啡 → 天天鮮 → 李鵠餅店\n` +
            `• **1 日美食快閃**：串起仁愛市場、委託行、正濱與廟口經典小吃\n` +
            `• **2 天 1 夜山海慢旅**：Day 1 市區步行圈，Day 2 中繼老宅 → 東岸海岸與海科館\n\n` +
            `點下方即可一鍵套用到「我的行程」並打開地圖對照！`,
          actions: [
            { label: '郵輪 6–8 小時', type: 'apply_preset', presetId: 'cruise_6_8h' },
            { label: '1 日美食快閃', type: 'apply_preset', presetId: 'oneday_flash' },
            { label: '2 天 1 夜慢旅', type: 'apply_preset', presetId: 'twoday_slow' }
          ]
        };
      }
      return {
        text:
          `✨ Here are 3 smart presets that auto-adapt to your Day, Mode & Rain settings:\n` +
          `• **Cruise Shore 6–8h**: Ocean Plaza → Keelung Tower → Zhengbin → Tuman Café → Tiantianxian → Lee Ku Bakery\n` +
          `• **1-Day Food Flash**: Ren'ai Market, alleys, Zhengbin & Miaokou classics\n` +
          `• **2D1N Slow Coast & City**: Day 1 Zone A, Day 2 Relay → Zone B coast`,
        actions: [
          { label: 'Cruise 6–8h', type: 'apply_preset', presetId: 'cruise_6_8h' },
          { label: '1-Day Flash', type: 'apply_preset', presetId: 'oneday_flash' },
          { label: '2D1N Slow', type: 'apply_preset', presetId: 'twoday_slow' }
        ]
      };
    }

    // 8. Map toggle question
    if (/(地圖|顯示地圖|隱藏地圖|關掉地圖|打開地圖|map)/.test(lower)) {
      return {
        text: isZh
          ? `沒問題！你可以隨時點擊畫面上的「顯示地圖／隱藏地圖」按鈕，或直接按下方切換：`
          : `Sure! Toggle the interactive map anytime right here or from the toolbar:`,
        actions: [{ label: isZh ? '切換地圖顯示／隱藏' : 'Toggle Map View', type: 'toggle_map' }]
      };
    }

    // 9. Friendly fallback with curated quick actions
    if (isZh) {
      return {
        text:
          `收到「${q}」！為了做到**零幻覺不瞎猜**，我會嚴格依照基隆 20 處知識圖譜與即時氣象回答。\n\n` +
          `你可以試試問我：\n` +
          `• 「下雨要去哪裡躲雨？」\n` +
          `• 「大王肉鬆可以帶上飛機嗎？」\n` +
          `• 「週一哪些有開？」\n` +
          `• 「怎麼去正濱漁港／停車停哪？」\n` +
          `• 「幫我健檢我的行程」或直接輸入景點名字！`,
        actions: [
          { label: '下雨去哪？', type: 'ask', prompt: '下雨要去哪裡躲雨？' },
          { label: '檢疫提醒', type: 'ask', prompt: '大王肉鬆可以帶上飛機嗎？' },
          { label: '健檢我的行程', type: 'ask', prompt: '幫我健檢我的行程' }
        ]
      };
    }
    return {
      text:
        `Thanks for asking "${q}"! To stay **zero-hallucination**, I answer strictly from the 20-spot Keelung Knowledge Graph & live weather.\n\n` +
        `Try asking:\n` +
        `• "Where should I go in the rain?"\n` +
        `• "Can I bring pork floss on my flight?"\n` +
        `• "What is open on Monday?"\n` +
        `• "How do I get to Zhengbin / parking?"`,
      actions: [
        { label: 'Rainy spots?', type: 'ask', prompt: 'Where should I go in the rain?' },
        { label: 'Customs check', type: 'ask', prompt: 'Can I bring pork floss on my flight?' },
        { label: 'Check itinerary', type: 'ask', prompt: 'Check my itinerary' }
      ]
    };
  }

  // ====== Optional Gemini Data Enterprise Assistant API (SSE Streaming) ======
  // Security: All credentials stay strictly in browser localStorage; NEVER hardcoded!
  const GEMINI_CFG_STORAGE = 'keelunggo_gemini_enterprise_cfg_v1';

  function getGeminiConfig() {
    try {
      const raw = localStorage.getItem(GEMINI_CFG_STORAGE);
      if (!raw) return { enabled: false, baseUrl: '', projectId: '', token: '', chatId: '' };
      const parsed = JSON.parse(raw);
      return {
        enabled: !!parsed.enabled,
        baseUrl: String(parsed.baseUrl || '').trim().replace(/\/+$/, ''),
        projectId: String(parsed.projectId || '').trim(),
        token: String(parsed.token || '').trim(),
        chatId: String(parsed.chatId || '').trim()
      };
    } catch (e) {
      return { enabled: false, baseUrl: '', projectId: '', token: '', chatId: '' };
    }
  }

  function saveGeminiConfig(cfg) {
    try {
      const cleaned = {
        enabled: !!cfg.enabled,
        baseUrl: String(cfg.baseUrl || '').trim().replace(/\/+$/, ''),
        projectId: String(cfg.projectId || '').trim(),
        token: String(cfg.token || '').trim(),
        chatId: String(cfg.chatId || '').trim()
      };
      localStorage.setItem(GEMINI_CFG_STORAGE, JSON.stringify(cleaned));
      return cleaned;
    } catch (e) {
      return cfg;
    }
  }

  function clearGeminiConfig() {
    try { localStorage.removeItem(GEMINI_CFG_STORAGE); } catch (e) {}
  }

  function geminiHeaders(cfg, includeJson) {
    const h = {
      Authorization: `Bearer ${cfg.token}`,
      'x-application-tenant': cfg.projectId
    };
    if (includeJson) h['Content-Type'] = 'application/json';
    return h;
  }

  async function testGeminiConnection(rawCfg) {
    const cfg = {
      baseUrl: String(rawCfg.baseUrl || '').trim().replace(/\/+$/, ''),
      projectId: String(rawCfg.projectId || '').trim(),
      token: String(rawCfg.token || '').trim(),
      chatId: String(rawCfg.chatId || '').trim()
    };
    if (!cfg.baseUrl || !cfg.projectId || !cfg.token) {
      return { ok: false, message: '請填寫完整的 API Base URL、Project ID 與 Project Token。' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(`${cfg.baseUrl}/assistant/chat/list`, {
        method: 'GET',
        headers: geminiHeaders(cfg, false),
        signal: controller.signal
      });
      clearTimeout(timer);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok) {
        return { ok: false, message: `API 回應錯誤（HTTP ${res.status}），請檢查 Project ID 與 Token。` };
      }
      if (ct.includes('text/html')) {
        return {
          ok: false,
          message: '這個網址回傳的是「網頁 HTML」，不是 API JSON！請到平台後台的 API 文件（Swagger/OpenAPI）或瀏覽器 F12 → Network 分頁，複製真正的後端 API 網址。'
        };
      }
      const data = await res.json();
      const chats = Array.isArray(data.data) ? data.data : [];
      const picked = cfg.chatId || (chats.length ? chats[chats.length - 1]._id : '');
      return {
        ok: true,
        chats,
        pickedChatId: picked,
        message: chats.length
          ? `連線成功！共找到 ${chats.length} 個對話${picked ? `（預設使用 ${picked}）` : ''}。`
          : 'API 連線成功（JSON 正常），但目前對話列表為空，發問時會自動嘗試建立新對話。'
      };
    } catch (err) {
      clearTimeout(timer);
      return { ok: false, message: '無法連線至該 API（網址錯誤、逾時或 CORS 限制）。' };
    }
  }

  async function resolveGeminiChatId(cfg) {
    if (cfg.chatId) return cfg.chatId;
    const listRes = await fetch(`${cfg.baseUrl}/assistant/chat/list`, {
      method: 'GET',
      headers: geminiHeaders(cfg, false)
    });
    const listCt = (listRes.headers.get('content-type') || '').toLowerCase();
    if (!listRes.ok || listCt.includes('text/html')) {
      throw new Error('INVALID_BASE_URL');
    }
    const listJson = await listRes.json();
    const chats = Array.isArray(listJson.data) ? listJson.data : [];
    if (chats.length && chats[chats.length - 1]._id) {
      return chats[chats.length - 1]._id;
    }
    // Create a new chat if list is empty
    const createRes = await fetch(`${cfg.baseUrl}/assistant/chat/create`, {
      method: 'POST',
      headers: geminiHeaders(cfg, true),
      body: JSON.stringify({})
    });
    if (!createRes.ok) throw new Error('CREATE_CHAT_FAILED');
    const created = await createRes.json();
    const newId = created?.data?.insertedId || created?.data?._id || '';
    if (!newId) throw new Error('NO_CHAT_ID');
    return newId;
  }

  async function askGeminiStreaming(question, cfg, onProgress) {
    const chatId = await resolveGeminiChatId(cfg);
    const res = await fetch(`${cfg.baseUrl}/assistant/chat/${encodeURIComponent(chatId)}`, {
      method: 'POST',
      headers: geminiHeaders(cfg, true),
      body: JSON.stringify({ q: question, streaming: true })
    });

    if (!res.ok) {
      throw new Error(`HTTP_${res.status}`);
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('text/html')) {
      throw new Error('HTML_RESPONSE');
    }

    // Standard non-stream JSON fallback just in case
    if (ct.includes('application/json') && !res.body) {
      const data = await res.json();
      return data.result || data.data?.result || JSON.stringify(data);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let finalResult = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(jsonStr);
          if (parsed && parsed.result !== undefined && parsed.result !== null) {
            finalResult = typeof parsed.result === 'string' ? parsed.result : JSON.stringify(parsed.result, null, 2);
            if (onProgress) onProgress(finalResult);
          }
        } catch (e) {
          // Ignore partial SSE JSON chunks
        }
      }
    }

    return finalResult || 'NO ANSWER!';
  }

  window.KEELUNG_CHAT = {
    answerQuestion,
    getGeminiConfig,
    saveGeminiConfig,
    clearGeminiConfig,
    testGeminiConnection,
    askGeminiStreaming
  };
})();
