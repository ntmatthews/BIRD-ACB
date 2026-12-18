(() => {
      const $ = (id) => document.getElementById(id);
      const controls = [...document.querySelectorAll("input, select, textarea:not(#output)")];
      const ip4Pattern = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)$/;
      const ip6Pattern = /^[0-9a-fA-F:]+$/;
      let toastTimer;

      function isIpv4(value) {
        return ip4Pattern.test(value);
      }

      function isIp(value) {
        if (isIpv4(value)) return true;
        if (!value.includes(":") || !ip6Pattern.test(value)) return false;
        try {
          return new URL(`http://[${value}]/`).hostname.length > 2;
        } catch {
          return false;
        }
      }

      function isPrefix(value) {
        const parts = value.split("/");
        if (parts.length !== 2 || !/^\d+$/.test(parts[1])) return false;
        const max = parts[0].includes(":") ? 128 : 32;
        return isIp(parts[0]) && Number(parts[1]) <= max;
      }

      function fail(message) {
        $("validation").textContent = message;
        $("validation").classList.add("visible");
        $("status").textContent = "Check configuration inputs";
        $("status").classList.add("invalid");
        $("output").value = "";
        $("lineCount").textContent = "0 lines";
        return false;
      }

      function clearError() {
        $("validation").textContent = "";
        $("validation").classList.remove("visible");
        $("status").textContent = "Configuration ready";
        $("status").classList.remove("invalid");
      }

      function addChannel(lines, family, importPolicy, exportPolicy) {
        lines.push(`    ${family} {`, `        import ${importPolicy};`, `        export ${exportPolicy};`, "    };");
      }

      function getAnnouncedPrefixes() {
        return [...new Set($("announcedPrefixes").value.split(/\r?\n/).map((prefix) => prefix.trim()).filter(Boolean))];
      }

      function updateAnnouncementSummary() {
        const summary = $("announcementSummary");
        const prefixes = getAnnouncedPrefixes();
        summary.classList.remove("ready", "invalid");
        if (!prefixes.length) {
          summary.textContent = "No prefixes entered. BGP export stays blocked until you add an allow-list.";
          return;
        }
        const invalid = prefixes.filter((prefix) => !isPrefix(prefix));
        if (invalid.length) {
          summary.classList.add("invalid");
          summary.textContent = `Fix invalid prefix${invalid.length === 1 ? "" : "es"}: ${invalid.join(", ")}`;
          return;
        }
        const families = [
          prefixes.some((prefix) => !prefix.includes(":")) ? "IPv4" : "",
          prefixes.some((prefix) => prefix.includes(":")) ? "IPv6" : ""
        ].filter(Boolean);
        summary.classList.add("ready");
        summary.textContent = `${prefixes.length} valid prefix${prefixes.length === 1 ? "" : "es"} ready for ${families.join(" and ")} filters.`;
      }

      const peerRoles = {
        upstream: "Upstream",
        "ix-peer": "IX peer",
        "route-server": "IX route server",
        peer: "Bilateral peer",
        customer: "Customer",
        other: "Other"
      };
      let peerCounter = 0;

      function getPeerProtocolName(card) {
        if (card.dataset.sessionKind === "custom") {
          return extractBirdBgpProtocolBlocks(card.querySelector('[data-field="customConfig"]').value)[0]?.name || "";
        }
        return card.querySelector('[data-field="name"]').value.trim();
      }

      function refreshPeerTitles() {
        [...document.querySelectorAll("#bgpPeers .peer-session")].forEach((card, index) => {
          if (card.dataset.sessionKind === "custom") {
            const name = getPeerProtocolName(card);
            card.querySelector("[data-peer-title]").textContent = `Custom BGP${name ? ` / ${name}` : ` / Session ${index + 1}`}`;
            return;
          }
          const role = card.querySelector('[data-field="role"]').value;
          const name = card.querySelector('[data-field="name"]').value.trim();
          const group = card.querySelector('[data-field="group"]').value.trim();
          const title = [peerRoles[role], group, name || `Session ${index + 1}`].filter(Boolean).join(" / ");
          card.querySelector("[data-peer-title]").textContent = title;
          card.querySelector('[data-ttl-field]').hidden = !card.querySelector('[data-field="multihop"]').checked;
        });
        syncPeerOrderControls();
        syncMultihomingGuide();
      }

      function syncPeerOrderControls() {
        const cards = [...document.querySelectorAll("#bgpPeers .peer-session")];
        cards.forEach((card, index) => {
          card.querySelector("[data-move-up]").disabled = index === 0;
          card.querySelector("[data-move-down]").disabled = index === cards.length - 1;
        });
      }

      function movePeer(card, direction) {
        const cards = [...document.querySelectorAll("#bgpPeers .peer-session")];
        const index = cards.indexOf(card);
        if (direction < 0 && index > 0) $("bgpPeers").insertBefore(card, cards[index - 1]);
        else if (direction > 0 && index >= 0 && index < cards.length - 1) {
          $("bgpPeers").insertBefore(cards[index + 1], card);
        }
        refreshPeerTitles();
        generate();
      }

      function syncMultihomingGuide() {
        const upstreams = [...document.querySelectorAll("#bgpPeers .peer-session")]
          .filter((card) => card.dataset.sessionKind !== "custom" &&
            card.querySelector('[data-field="role"]').value === "upstream");
        const guide = $("multihomingGuide");
        guide.hidden = upstreams.length < 2;
        const select = $("preferredUpstream");
        const selected = select.value;
        select.replaceChildren(...upstreams.map((card, index) => {
          const option = document.createElement("option");
          option.value = card.dataset.peerId;
          const name = card.querySelector('[data-field="name"]').value.trim() || `Upstream ${index + 1}`;
          const address = card.querySelector('[data-field="address"]').value.trim();
          option.textContent = address ? `${name} (${address})` : name;
          return option;
        }));
        if (upstreams.some((card) => card.dataset.peerId === selected)) select.value = selected;
      }

      function addPeer(values = {}) {
        const card = $("bgpPeerTemplate").content.firstElementChild.cloneNode(true);
        card.dataset.peerId = `peer-${++peerCounter}`;
        card.dataset.sessionKind = "guided";
        const fields = ["role", "group", "name", "localAs", "address", "neighborAs", "source", "password", "localPref", "import", "export", "ttl"];
        fields.forEach((field) => {
          if (values[field] !== undefined) card.querySelector(`[data-field="${field}"]`).value = values[field];
        });
        ["ipv4", "ipv6", "multihop", "bfd"].forEach((field) => {
          if (values[field] !== undefined) card.querySelector(`[data-field="${field}"]`).checked = values[field];
        });
        if (values.imported) {
          card.dataset.imported = "true";
          card.dataset.importedFrom = values.importedFrom || "";
        }
        const update = () => {
          refreshPeerTitles();
          generate();
        };
        card.querySelectorAll("input, select, textarea").forEach((control) => {
          control.addEventListener("input", update);
          control.addEventListener("change", update);
        });
        card.querySelector("[data-move-up]").addEventListener("click", () => movePeer(card, -1));
        card.querySelector("[data-move-down]").addEventListener("click", () => movePeer(card, 1));
        card.querySelector("[data-remove-peer]").addEventListener("click", () => {
          card.remove();
          refreshPeerTitles();
          generate();
        });
        $("bgpPeers").append(card);
        syncProtocolCards();
        refreshPeerTitles();
        generate();
        return card;
      }

      function addCustomPeer(values = {}) {
        const card = $("customPeerTemplate").content.firstElementChild.cloneNode(true);
        card.dataset.peerId = `peer-${++peerCounter}`;
        card.querySelector('[data-field="customConfig"]').value = values.customConfig || "";
        if (values.imported) {
          card.dataset.imported = "true";
          card.dataset.importedFrom = values.importedFrom || "";
        }
        const update = () => {
          refreshPeerTitles();
          generate();
        };
        card.querySelectorAll("input, select, textarea").forEach((control) => {
          control.addEventListener("input", update);
          control.addEventListener("change", update);
        });
        card.querySelector("[data-move-up]").addEventListener("click", () => movePeer(card, -1));
        card.querySelector("[data-move-down]").addEventListener("click", () => movePeer(card, 1));
        card.querySelector("[data-remove-peer]").addEventListener("click", () => {
          card.remove();
          refreshPeerTitles();
          generate();
        });
        $("bgpPeers").append(card);
        $("bgpEnabled").checked = true;
        syncProtocolCards();
        refreshPeerTitles();
        generate();
        return card;
      }

      function stripComments(text, format) {
        if (format === "bird") {
          return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*#.*$/gm, "");
        }
        return text.split(/\r?\n/).filter((line) => !/^\s*[!#]/.test(line)).join("\n");
      }

      function extractBirdBgpBlocks(text) {
        const blocks = [];
        const pattern = /\bprotocol\s+bgp(?:\s+([A-Za-z_][A-Za-z0-9_]*))?\s*\{/ig;
        let match;
        while ((match = pattern.exec(text))) {
          let depth = 1;
          let cursor = pattern.lastIndex;
          for (; cursor < text.length && depth > 0; cursor++) {
            if (text[cursor] === "{") depth += 1;
            if (text[cursor] === "}") depth -= 1;
          }
          const name = match[1] || `imported_bgp_${blocks.length + 1}`;
          if (depth !== 0) throw new Error(`Unclosed BGP protocol block: ${name}.`);
          blocks.push({ name, body: text.slice(pattern.lastIndex, cursor - 1) });
          pattern.lastIndex = cursor;
        }
        return blocks;
      }

      function birdPolicy(body, family, direction, warnings, protocolName) {
        const channel = new RegExp(`\\b${family}\\s*\\{([^}]*)\\}`, "i").exec(body);
        const scope = channel ? channel[1] : body;
        const known = new RegExp(`\\b${direction}\\s+(all|none)\\s*;`, "i").exec(scope);
        if (known) return known[1].toLowerCase();
        if (new RegExp(`\\b${direction}\\s+(?:filter|where)\\b`, "i").test(scope)) {
          warnings.add(`${protocolName}: ${direction} filter was not translated; set to none for review.`);
          return "none";
        }
        return direction === "import" ? "all" : "none";
      }

      function inferRole(value) {
        if (/\b(upstream|transit)\b/i.test(value)) return "upstream";
        if (/\broute.?server\b|\brs-client\b|^rs[_-]/i.test(value)) return "route-server";
        if (/\bexchange\b|(?:^|[^a-z0-9])ix(?:$|[^a-z0-9])/i.test(value)) return "ix-peer";
        if (/\bcustomer\b/i.test(value)) return "customer";
        if (/\bpeer\b/i.test(value)) return "peer";
        return "peer";
      }

      function safeProtocolName(value, fallback) {
        const name = value.replace(/[^A-Za-z0-9_]/g, "_").replace(/^[^A-Za-z_]+/, "");
        return name || fallback;
      }

      function isInitialPeerPlaceholder(card) {
        if (card.dataset.sessionKind === "custom") return false;
        return card.querySelector('[data-field="name"]').value === "upstream1" &&
          card.querySelector('[data-field="localAs"]').value === "65001" &&
          card.querySelector('[data-field="address"]').value === "198.51.100.1" &&
          card.querySelector('[data-field="neighborAs"]').value === "65002" &&
          card.querySelector('[data-field="role"]').value === "upstream" &&
          !card.querySelector('[data-field="group"]').value &&
          !card.querySelector('[data-field="source"]').value &&
          !card.querySelector('[data-field="password"]').value &&
          !card.querySelector('[data-field="localPref"]').value &&
          card.querySelector('[data-field="ipv4"]').checked &&
          !card.querySelector('[data-field="ipv6"]').checked &&
          !card.querySelector('[data-field="bfd"]').checked &&
          card.querySelector('[data-field="import"]').value === "all" &&
          card.querySelector('[data-field="export"]').value === "announced" &&
          !card.querySelector('[data-field="multihop"]').checked;
      }

      function parseBirdConfig(source) {
        const text = stripComments(source, "bird");
        const blocks = extractBirdBgpBlocks(text);
        const warnings = new Set();
        const peers = [];
        const routerId = /\brouter\s+id\s+([0-9.]+)\s*;/i.exec(text)?.[1] || "";
        blocks.forEach((block) => {
          const localAs = /\blocal\s+as\s+(\d+)\s*;/i.exec(block.body)?.[1];
          const neighborPattern = /\bneighbor\s+([^\s;]+)\s+as\s+(\d+)\s*;/ig;
          const neighbors = [...block.body.matchAll(neighborPattern)];
          if (!neighbors.length) {
            warnings.add(`${block.name}: no numeric "neighbor ADDRESS as ASN" statement found; skipped.`);
            return;
          }
          const families = [];
          if (/\bipv4\s*(?:\{|;)/i.test(block.body)) families.push("ipv4");
          if (/\bipv6\s*(?:\{|;)/i.test(block.body)) families.push("ipv6");
          if (!families.length) families.push("ipv4");
          const sourceAddress = /\bsource\s+address\s+([^\s;]+)\s*;/i.exec(block.body)?.[1] || "";
          const validSourceAddress = sourceAddress && isIp(sourceAddress) ? sourceAddress : "";
          if (sourceAddress && !validSourceAddress) warnings.add(`${block.name}: source address "${sourceAddress}" is not an IP address and was not imported.`);
          const multihopMatch = /\bmultihop(?:\s+(\d+))?\s*;/i.exec(block.body);
          const passwordMatch = /\bpassword\s+"((?:\\.|[^"\\])*)"\s*;/i.exec(block.body);
          const password = passwordMatch?.[1].replace(/\\(["\\])/g, "$1") || "";
          if (/\bpassword\b/i.test(block.body) && !passwordMatch) warnings.add(`${block.name}: password syntax was not recognized; enter the BGP MD5 password manually.`);
          const bfd = /\bbfd\s*;/i.test(block.body);
          const role = inferRole(block.name);
          if (!localAs) warnings.add(`${block.name}: source has no local AS; the imported field is blank. Enter the correct ASN.`);
          const perFamily = families.map((family) => ({
            family,
            import: birdPolicy(block.body, family, "import", warnings, block.name),
            export: birdPolicy(block.body, family, "export", warnings, block.name)
          }));
          const policy = (direction) => {
            const choices = new Set(perFamily.map((entry) => entry[direction]));
            if (choices.size > 1) {
              warnings.add(`${block.name}: different ${direction} policies by address family cannot be represented in one session; set to none for review.`);
              return "none";
            }
            return perFamily[0][direction];
          };
          const importedExport = policy("export");
          if (importedExport === "all") {
            warnings.add(`${block.name}: unrestricted export was replaced with the shared announced-prefix allow-list. Add the prefixes this peer should receive.`);
          }
          if (families.length > 1) warnings.add(`${block.name}: one import/export policy is applied to all translated address families.`);
          if (neighbors.length > 1) warnings.add(`${block.name}: split multiple neighbors into separate BIRD protocols.`);
          neighbors.forEach((neighbor, index) => {
            const address = neighbor[1];
            if (!isIp(address)) {
              warnings.add(`${block.name}: unsupported neighbor address "${address}"; skipped.`);
              return;
            }
            const baseName = neighbors.length === 1 ? block.name : `${block.name}_${index + 1}`;
            peers.push({
              role,
              group: role === "peer" ? "" : block.name,
              name: safeProtocolName(baseName, `bird_peer_${peers.length + 1}`),
              localAs: localAs || "",
              address,
              neighborAs: neighbor[2],
              source: validSourceAddress,
              password,
              ipv4: families.includes("ipv4"),
              ipv6: families.includes("ipv6"),
              import: policy("import"),
              export: importedExport === "none" ? "none" : "announced",
              multihop: Boolean(multihopMatch),
              bfd,
              ttl: multihopMatch?.[1] || "64",
              imported: true
            });
          });
        });
        if (!peers.length) throw new Error("No supported BIRD BGP neighbors found. Expected protocol bgp blocks with numeric neighbor ADDRESS as ASN statements.");
        if (/\b(?:ospf|static|kernel|direct|pipe)\b/i.test(text)) warnings.add("Non-BGP protocols were found but are not translated.");
        if (/\bprotocol\s+bfd\b/i.test(text)) warnings.add("BIRD BFD interface timers are not imported; form defaults are used for BFD-enabled neighbors.");
        if (/\bbgp_local_pref\s*=/i.test(text)) warnings.add("BGP local-preference filter logic was not imported; set per-upstream preference manually.");
        return { peers, routerId, warnings: [...warnings] };
      }

      function parseFrrConfig(source) {
        const lines = stripComments(source, "frr").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const warnings = new Set();
        const neighborMap = new Map();
        let localAs = "";
        let routerId = "";
        let addressFamily = "";
        let hasAddressFamily = false;
        lines.forEach((line) => {
          let match = line.match(/^router\s+bgp\s+(\d+)/i);
          if (match) {
            localAs = match[1];
            return;
          }
          match = line.match(/^bgp\s+router-id\s+([0-9.]+)/i);
          if (match) {
            routerId = match[1];
            return;
          }
          match = line.match(/^address-family\s+(ipv4|ipv6)(?:\s+unicast)?/i);
          if (match) {
            addressFamily = match[1].toLowerCase();
            hasAddressFamily = true;
            return;
          }
          if (/^exit-address-family/i.test(line)) {
            addressFamily = "";
            return;
          }
          match = line.match(/^neighbor\s+(\S+)\s+remote-as\s+(\d+)\s*$/i);
          if (match) {
            neighborMap.set(match[1], {
              address: match[1],
              neighborAs: match[2],
              localAs,
              source: "",
              password: "",
              description: "",
              activeFamilies: new Set(),
              routeMapIn: false,
              routeMapOut: false,
              multihop: false,
              bfd: false,
              ttl: "64"
            });
            return;
          }
          if (/^neighbor\s+\S+\s+remote-as\s+(?:external|internal)\s*$/i.test(line)) {
            warnings.add("FRR external/internal remote-AS syntax is not translated; use a numeric neighbor AS.");
            return;
          }
          match = line.match(/^neighbor\s+(\S+)\s+(.*)$/i);
          if (!match) return;
          const peer = neighborMap.get(match[1]);
          if (!peer) return;
          const command = match[2];
          if (/^activate$/i.test(command)) {
            peer.activeFamilies.add(addressFamily || "ipv4");
          } else if ((match = command.match(/^update-source\s+(\S+)/i))) {
            peer.source = match[1];
          } else if ((match = command.match(/^ebgp-multihop(?:\s+(\d+))?/i))) {
            peer.multihop = true;
            peer.ttl = match[1] || "64";
          } else if ((match = command.match(/^local-as\s+(\d+)/i))) {
            peer.localAs = match[1];
          } else if ((match = command.match(/^description\s+(.+)/i))) {
            peer.description = match[1];
          } else if (/^bfd(?:\s|$)/i.test(command)) {
            peer.bfd = true;
          } else if ((match = command.match(/^password\s+(?:(\d+)\s+)?(.+)$/i))) {
            if (!match[1] || match[1] === "0") peer.password = match[2].replace(/^["']|["']$/g, "");
            else warnings.add(`${peer.address}: encrypted FRR password type ${match[1]} cannot be converted; re-enter the cleartext password.`);
          } else if ((match = command.match(/^route-map\s+\S+\s+(in|out)/i))) {
            if (match[1].toLowerCase() === "in") peer.routeMapIn = true;
            else peer.routeMapOut = true;
            warnings.add(`${peer.address}: route-map policy was not translated; affected direction set to none.`);
          }
        });
        const peers = [];
        neighborMap.forEach((peer, address) => {
          if (!isIp(address)) {
            warnings.add(`${address}: unsupported neighbor address; skipped.`);
            return;
          }
          if (!peer.localAs) warnings.add(`${address}: source has no local AS; the imported field is blank. Enter the correct ASN.`);
          const families = peer.activeFamilies.size ? [...peer.activeFamilies] : ["ipv4"];
          if (hasAddressFamily && !peer.activeFamilies.size) {
            warnings.add(`${address}: no address-family activation was found; IPv4 unicast was selected as a starting point. Verify it manually.`);
          }
          const roleHint = `${peer.description} ${address}`;
          const role = inferRole(roleHint);
          const source = peer.source && isIp(peer.source) ? peer.source : "";
          if (peer.source && !source) warnings.add(`${address}: update-source "${peer.source}" is not an IP address; source address left blank.`);
          peers.push({
            role,
            group: peer.description,
            name: safeProtocolName(`frr_${address}`, `frr_peer_${peers.length + 1}`),
            localAs: peer.localAs || "",
            address,
            neighborAs: peer.neighborAs,
            source,
            password: peer.password,
            ipv4: families.includes("ipv4"),
            ipv6: families.includes("ipv6"),
            import: peer.routeMapIn ? "none" : "all",
            export: "none",
            multihop: peer.multihop,
            bfd: peer.bfd,
            ttl: peer.ttl,
            imported: true
          });
        });
        if (!peers.length) throw new Error("No supported FRR neighbors found. Expected router bgp ASN and neighbor ADDRESS remote-as ASN.");
        warnings.add("FRR outbound policy is not translated; export is set to none to avoid accidental route leaks.");
        if (/\bbfd\b/i.test(lines.join("\n"))) warnings.add("FRR BFD timers and profiles are not imported; form defaults are used for BFD-enabled neighbors.");
        if (/\b(?:route-map|prefix-list|community-list|network|redistribute|ospf)\b/i.test(lines.join("\n"))) {
          warnings.add("FRR policy, network, redistribution, or non-BGP statements were found but are not translated.");
        }
        return { peers, routerId, warnings: [...warnings] };
      }

      function generate() {
        if ($("configMode").value === "native") {
          clearError();
          const nativeConfig = $("nativeConfig").value.trimEnd();
          $("output").value = nativeConfig ? `${nativeConfig}\n` : "";
          const lineCount = nativeConfig ? nativeConfig.split(/\r?\n/).length : 0;
          $("lineCount").textContent = `${lineCount} lines`;
          $("status").textContent = "Native config draft — syntax check required";
          return true;
        }
        clearError();
        const routerId = $("routerId").value.trim();
        if (!isIpv4(routerId)) return fail("Router ID must be a valid IPv4 address.");
        const lines = [];
        const logTarget = $("logTarget").value;
        lines.push(`router id ${routerId};`);
        if (logTarget.trim()) lines.push(`log ${logTarget};`);
        lines.push("", "# BIRD builder metadata: announced-prefixes-v1");
        getAnnouncedPrefixes().filter(isPrefix).forEach((prefix) => {
          lines.push(`# BIRD builder announced-prefix: ${prefix}`);
        });
        if ($("deviceEnabled").checked) {
          const scanTime = Number($("scanTime").value);
          if (!Number.isInteger(scanTime) || scanTime < 1 || scanTime > 3600) return fail("Interface scan interval must be between 1 and 3600 seconds.");
          lines.push("", "protocol device {", `    scan time ${scanTime};`, "}");
        }

        if ($("bfdEnabled").checked) {
          const iface = $("bfdInterface").value.trim();
          if (!iface || /["\\\r\n]/.test(iface)) return fail("Enter a valid BFD interface name or pattern.");
          const minRx = Number($("bfdMinRx").value);
          const minTx = Number($("bfdMinTx").value);
          const idleTx = Number($("bfdIdleTx").value);
          const multiplier = Number($("bfdMultiplier").value);
          if (![minRx, minTx, idleTx].every((interval) => Number.isInteger(interval) && interval >= 1 && interval <= 60000)) {
            return fail("BFD intervals must be between 1 and 60000 milliseconds.");
          }
          if (!Number.isInteger(multiplier) || multiplier < 1 || multiplier > 255) return fail("BFD detection multiplier must be between 1 and 255.");
          lines.push(
            "",
            "protocol bfd {",
            `    interface "${iface}" {`,
            `        min rx interval ${minRx} ms;`,
            `        min tx interval ${minTx} ms;`,
            `        idle tx interval ${idleTx} ms;`,
            `        multiplier ${multiplier};`,
            "    };",
            "}"
          );
        }

        if ($("directEnabled").checked) {
          const iface = $("directInterface").value.trim();
          if (!iface || /["\r\n]/.test(iface)) return fail("Enter a valid Direct interface name or pattern.");
          const families = [];
          if ($("directIpv4").checked) families.push("ipv4");
          if ($("directIpv6").checked) families.push("ipv6");
          if (!families.length) return fail("Direct: select at least one address family.");
          lines.push("", "protocol direct {", ...families.map((family) => `    ${family};`), `    interface "${iface}";`, "}");
        }

        if ($("kernelEnabled").checked) {
          const families = [];
          if ($("kernelIpv4").checked) families.push("ipv4");
          if ($("kernelIpv6").checked) families.push("ipv6");
          if (!families.length) return fail("Kernel: select at least one address family.");
          if (families.length > 1) {
            families.forEach((family) => {
              lines.push("", `protocol kernel kernel_${family} {`);
              addChannel(lines, family, $("kernelImport").value, $("kernelExport").value);
              lines.push("}");
            });
          } else {
            lines.push("", "protocol kernel {");
            addChannel(lines, families[0], $("kernelImport").value, $("kernelExport").value);
            lines.push("}");
          }
        }

        if ($("staticEnabled").checked) {
          const families = [];
          if ($("staticIpv4").checked) families.push("ipv4");
          if ($("staticIpv6").checked) families.push("ipv6");
          if (!families.length) return fail("Static routes: select at least one address family.");
          const routes = $("staticRoutes").value.split(/\r?\n/).map((route) => route.trim()).filter(Boolean);
          const parsed = [];
          for (const route of routes) {
            const match = route.match(/^(\S+)\s+(?:(via)\s+(\S+)|(blackhole|unreachable|prohibit))$/i);
            if (!match || !isPrefix(match[1]) || (match[3] && !isIp(match[3]))) {
              return fail(`Invalid static route: "${route}". Use network via gateway or network blackhole.`);
            }
            const routeFamily = match[1].includes(":") ? "ipv6" : "ipv4";
            if (!families.includes(routeFamily)) return fail(`${match[1]} requires the ${routeFamily} static family to be enabled.`);
            parsed.push({
              family: routeFamily,
              statement: `    route ${match[1]} ${match[2] ? `via ${match[3]}` : match[4].toLowerCase()};`
            });
          }
          if (families.length > 1) {
            families.forEach((family) => {
              const familyRoutes = parsed.filter((route) => route.family === family).map((route) => route.statement);
              lines.push("", `protocol static static_${family} {`, `    ${family};`,
                ...(familyRoutes.length ? familyRoutes : ["    # Add routes in the form network via gateway;"]),
                "}");
            });
          } else {
            lines.push("", "protocol static {", `    ${families[0]};`,
              ...(parsed.length ? parsed.map((route) => route.statement) : ["    # Add routes in the form network via gateway;"]),
              "}");
          }
        }

        if ($("bgpEnabled").checked) {
          const sessions = [...document.querySelectorAll("#bgpPeers .peer-session")];
          if (!sessions.length) return fail("Add at least one BGP session or turn the BGP toggle off.");
          const guidedSessions = sessions.filter((session) => session.dataset.sessionKind !== "custom");
          const announcedPrefixes = getAnnouncedPrefixes();
          if (guidedSessions.some((session) => session.querySelector('[data-field="export"]').value === "announced")) {
            if (!announcedPrefixes.length) return fail("Add at least one owned prefix to the shared announced-prefix allow-list before enabling BGP export.");
            const invalidPrefixes = announcedPrefixes.filter((prefix) => !isPrefix(prefix));
            if (invalidPrefixes.length) return fail(`Fix invalid announced prefix${invalidPrefixes.length === 1 ? "" : "es"}: ${invalidPrefixes.join(", ")}.`);
          }
          const usedNames = new Set();
          for (const [index, session] of sessions.entries()) {
            const value = (field) => session.querySelector(`[data-field="${field}"]`);
            if (session.dataset.sessionKind === "custom") {
              const customConfig = value("customConfig").value.trim();
              const protocolBlocks = extractBirdProtocolBlocks(customConfig);
              const bgpBlocks = protocolBlocks.filter((block) => block.type.toLowerCase() === "bgp");
              if (protocolBlocks.length !== 1 || bgpBlocks.length !== 1) {
                return fail(`Custom BGP session ${index + 1}: enter exactly one complete, named BIRD protocol bgp block.`);
              }
              const customBlock = bgpBlocks[0];
              if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(customBlock.name)) {
                return fail(`Custom BGP session ${index + 1}: its protocol name must start with a letter or underscore and contain only letters, numbers, and underscores.`);
              }
              if (usedNames.has(customBlock.name)) return fail(`BGP protocol name "${customBlock.name}" is duplicated. Each session needs a unique name.`);
              const residual = blankRanges(customConfig, [{ start: customBlock.start, end: customBlock.end }]);
              if (maskBirdCommentsAndStrings(residual).trim()) {
                return fail(`Custom BGP session "${customBlock.name}": enter only its BGP protocol block here. Put shared filters or other statements in Additional BIRD 3 statements.`);
              }
              usedNames.add(customBlock.name);
              lines.push("", customConfig);
              continue;
            }
            const name = value("name").value.trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) return fail(`BGP session ${index + 1}: protocol name must start with a letter or underscore and contain only letters, numbers, and underscores.`);
            if (usedNames.has(name)) return fail(`BGP protocol name "${name}" is duplicated. Each session needs a unique name.`);
            usedNames.add(name);
            const localAsText = value("localAs").value.trim();
            const neighborAsText = value("neighborAs").value.trim();
            if (!localAsText) return fail(`${name}: local AS is required. Enter the ASN for this router.`);
            if (!neighborAsText) return fail(`${name}: neighbor AS is required. Enter the remote ASN.`);
            const localAs = Number(localAsText);
            const neighborAs = Number(neighborAsText);
            if (!Number.isInteger(localAs) || localAs < 1 || localAs > 4294967295) return fail(`${name}: local AS must be between 1 and 4294967295.`);
            if (!Number.isInteger(neighborAs) || neighborAs < 1 || neighborAs > 4294967295) return fail(`${name}: neighbor AS must be between 1 and 4294967295.`);
            const neighborAddress = value("address").value.trim();
            const sourceAddress = value("source").value.trim();
            const password = value("password").value;
            if (!isIp(neighborAddress)) return fail(`${name}: enter a valid IPv4 or IPv6 neighbor address.`);
            if (sourceAddress && !isIp(sourceAddress)) return fail(`${name}: local source address must be a valid IPv4 or IPv6 address.`);
            if (password && (password.length > 80 || /[^\x20-\x7e]/.test(password))) {
              return fail(`${name}: TCP MD5 password must contain 1–80 printable ASCII characters.`);
            }
            const families = [];
            if (value("ipv4").checked) families.push("ipv4");
            if (value("ipv6").checked) families.push("ipv6");
            if (!families.length) return fail(`${name}: select at least one address family.`);
            const multihop = value("multihop").checked;
            const bfd = value("bfd").checked;
            const ttl = Number(value("ttl").value);
            if (multihop && (!Number.isInteger(ttl) || ttl < 2 || ttl > 255)) return fail(`${name}: multihop TTL must be between 2 and 255.`);
            if (bfd && !$("bfdEnabled").checked) return fail(`${name}: enable the BFD protocol before enabling BFD for this neighbor.`);
            const localPrefText = value("localPref").value.trim();
            if (localPrefText && (!/^\d+$/.test(localPrefText) || Number(localPrefText) > 4294967295)) {
              return fail(`${name}: local preference must be between 0 and 4294967295.`);
            }
            if (localPrefText && value("import").value !== "all") {
              return fail(`${name}: local preference requires route import to be set to All.`);
            }
            const exportMode = value("export").value;
            const exportPolicies = {};
            if (exportMode === "announced") {
              const matchingPrefixes = announcedPrefixes.filter((prefix) =>
                families.includes(prefix.includes(":") ? "ipv6" : "ipv4")
              );
              if (!matchingPrefixes.length) return fail(`${name}: the shared allow-list has no prefix matching this session's selected address families.`);
              families.forEach((family) => {
                const prefixes = announcedPrefixes.filter((prefix) => (prefix.includes(":") ? "ipv6" : "ipv4") === family);
                if (!prefixes.length) {
                  exportPolicies[family] = "none";
                  return;
                }
                const filterName = `builder_${name}_export_${family}`;
                lines.push("", `filter ${filterName} {`);
                if (prefixes.length) lines.push(`    if net ~ [ ${prefixes.join(", ")} ] then accept;`);
                lines.push("    reject;", "}");
                exportPolicies[family] = `filter ${filterName}`;
              });
            }
            const role = peerRoles[value("role").value] || peerRoles.other;
            const group = value("group").value.trim().replace(/[\u0000-\u001f\u007f]/g, " ");
            let importPolicy = value("import").value;
            if (localPrefText) {
              const filterName = `builder_${name}_import_policy`;
              lines.push("", `filter ${filterName} {`, `    bgp_local_pref = ${Number(localPrefText)};`, "    accept;", "}");
              importPolicy = `filter ${filterName}`;
            }
            const escapedPassword = password.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
            lines.push("", `# ${role}${group ? ` - ${group}` : ""}`, `protocol bgp ${name} {`, `    local as ${localAs};`, `    neighbor ${neighborAddress} as ${neighborAs};`);
            if (sourceAddress) lines.push(`    source address ${sourceAddress};`);
            if (password) lines.push("    authentication md5;", `    password "${escapedPassword}";`);
            if (multihop) lines.push(`    multihop ${ttl};`);
            if (bfd) lines.push("    bfd;");
            families.forEach((family) => addChannel(lines, family, importPolicy, exportPolicies[family] || exportMode));
            lines.push("}");
          }
        }

        const extra = $("advancedStatements").value.trim();
        if (extra) lines.push("", extra);
        const generated = `${lines.join("\n")}\n`;
        $("output").value = generated;
        $("lineCount").textContent = `${generated.trimEnd().split(/\r?\n/).length} lines`;
        return true;
      }

      function syncConfigMode() {
        const native = $("configMode").value === "native";
        document.querySelectorAll(".builder-only").forEach((section) => {
          section.hidden = native;
        });
        $("advancedStatementsField").hidden = native;
        $("nativeConfigField").hidden = !native;
      }

      function syncSourcePlaceholder() {
        const examples = {
          "bird3-builder": "router id 192.0.2.1;\n# Paste a BIRD 3 config copied from the generated preview here.",
          "bird3-native": "router id 192.0.2.1;\nprotocol kernel {\n    ipv4 { import none; export all; };\n    ipv6 { import none; export all; };\n}",
          bird1: "router id 192.0.2.10;\nprotocol bgp upstream {\n    local as 64512;\n    neighbor 198.51.100.1 as 64496;\n    import all;\n    export none;\n}",
          bird2: "router id 192.0.2.10;\nprotocol device { scan time 10; }\nprotocol bgp upstream {\n    local as 64512;\n    neighbor 198.51.100.1 as 64496;\n    ipv4 { import all; export none; };\n}",
          frr: "router bgp 64512\n bgp router-id 192.0.2.10\n neighbor 198.51.100.1 remote-as 64496\n!"
        };
        $("sourceConfig").placeholder = examples[$("sourceFormat").value];
      }

      function syncProtocolCards() {
        document.querySelectorAll("[data-protocol]").forEach((card) => {
          const toggle = card.querySelector(".switch input");
          const body = card.querySelector(".card-body");
          body.classList.toggle("disabled-fields", !toggle.checked);
          body.setAttribute("aria-disabled", String(!toggle.checked));
          [...body.querySelectorAll("input, select, textarea, button")].forEach((control) => {
            control.disabled = !toggle.checked;
          });
        });
        refreshPeerTitles();
        syncConfigMode();
      }

      function notify(message) {
        $("toast").textContent = message;
        $("toast").classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => $("toast").classList.remove("show"), 1800);
      }

      async function copyConfig() {
        if ($("validation").classList.contains("visible")) return;
        try {
          await navigator.clipboard.writeText($("output").value);
          notify("Configuration copied");
        } catch {
          $("output").focus();
          $("output").select();
          const copied = document.execCommand("copy");
          if (copied) notify("Configuration copied");
          else notify("Copy unavailable. Select and copy the configuration.");
        }
      }

      function downloadConfig() {
        if ($("validation").classList.contains("visible")) return;
        const blob = new Blob([$("output").value], { type: "text/plain;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = "bird.conf";
        link.click();
        URL.revokeObjectURL(url);
      }

      function showTranslationResult(message, warning = false) {
        $("translatorResult").textContent = message;
        $("translatorResult").classList.toggle("warning", warning);
      }

      function maskBirdCommentsAndStrings(text) {
        const chars = text.split("");
        let state = "normal";
        let escaped = false;
        for (let index = 0; index < text.length; index += 1) {
          const current = text[index];
          const next = text[index + 1];
          if (state === "line-comment") {
            if (current === "\n") state = "normal";
            else chars[index] = " ";
          } else if (state === "block-comment") {
            if (current === "*" && next === "/") {
              chars[index] = " ";
              chars[index + 1] = " ";
              index += 1;
              state = "normal";
            } else if (current !== "\n") chars[index] = " ";
          } else if (state === "string") {
            if (current === "\n") state = "normal";
            else chars[index] = " ";
            if (escaped) escaped = false;
            else if (current === "\\") escaped = true;
            else if (current === '"') state = "normal";
          } else if (current === "#") {
            chars[index] = " ";
            state = "line-comment";
          } else if (current === "/" && next === "*") {
            chars[index] = " ";
            chars[index + 1] = " ";
            index += 1;
            state = "block-comment";
          } else if (current === '"') {
            chars[index] = " ";
            state = "string";
          }
        }
        return chars.join("");
      }

      function extractBirdProtocolBlocks(text) {
        const masked = maskBirdCommentsAndStrings(text);
        const pattern = /\bprotocol\s+([A-Za-z_][A-Za-z0-9_]*)(?:\s+([A-Za-z_][A-Za-z0-9_]*))?\s*\{/ig;
        const blocks = [];
        let match;
        while ((match = pattern.exec(masked))) {
          const open = match.index + match[0].lastIndexOf("{");
          let depth = 1;
          let close = open + 1;
          for (; close < masked.length && depth > 0; close += 1) {
            if (masked[close] === "{") depth += 1;
            if (masked[close] === "}") depth -= 1;
          }
          if (depth !== 0) continue;
          blocks.push({
            type: match[1],
            name: match[2] || "",
            start: match.index,
            bodyStart: open + 1,
            bodyEnd: close - 1,
            end: close,
            body: text.slice(open + 1, close - 1)
          });
          pattern.lastIndex = close;
        }
        return blocks;
      }

      function extractBirdBgpProtocolBlocks(text) {
        return extractBirdProtocolBlocks(text).filter((block) => block.type.toLowerCase() === "bgp");
      }

      function extractBirdChannels(body) {
        const masked = maskBirdCommentsAndStrings(body);
        const pattern = /\b(ipv4|ipv6)\s*\{/ig;
        const channels = [];
        let match;
        let scanIndex = 0;
        let depth = 0;
        while ((match = pattern.exec(masked))) {
          for (; scanIndex < match.index; scanIndex += 1) {
            if (masked[scanIndex] === "{") depth += 1;
            if (masked[scanIndex] === "}") depth -= 1;
          }
          if (depth !== 0) {
            for (; scanIndex < pattern.lastIndex; scanIndex += 1) {
              if (masked[scanIndex] === "{") depth += 1;
              if (masked[scanIndex] === "}") depth -= 1;
            }
            continue;
          }
          const open = match.index + match[0].lastIndexOf("{");
          let channelDepth = 1;
          let close = open + 1;
          for (; close < masked.length && channelDepth > 0; close += 1) {
            if (masked[close] === "{") channelDepth += 1;
            if (masked[close] === "}") channelDepth -= 1;
          }
          if (channelDepth !== 0) continue;
          while (/\s/.test(masked[close] || "")) close += 1;
          if (masked[close] === ";") close += 1;
          channels.push({
            family: match[1].toLowerCase(),
            start: match.index,
            end: close,
            text: body.slice(match.index, close)
          });
          scanIndex = close;
          pattern.lastIndex = close;
        }
        return channels;
      }

      function extractBirdFilterBlocks(text) {
        const masked = maskBirdCommentsAndStrings(text);
        const pattern = /\bfilter\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/ig;
        const blocks = [];
        let match;
        while ((match = pattern.exec(masked))) {
          const open = match.index + match[0].lastIndexOf("{");
          let depth = 1;
          let close = open + 1;
          for (; close < masked.length && depth > 0; close += 1) {
            if (masked[close] === "{") depth += 1;
            if (masked[close] === "}") depth -= 1;
          }
          if (depth !== 0) continue;
          blocks.push({
            name: match[1],
            start: match.index,
            end: close,
            body: text.slice(open + 1, close - 1)
          });
          pattern.lastIndex = close;
        }
        return blocks;
      }

      function blankRanges(text, ranges) {
        const chars = text.split("");
        ranges.forEach(({ start, end }) => {
          for (let index = start; index < end; index += 1) {
            if (chars[index] !== "\n" && chars[index] !== "\r") chars[index] = " ";
          }
        });
        return chars.join("");
      }

      function repairMixedKernelChannels(source) {
        const protocolBlocks = extractBirdProtocolBlocks(source);
        const repairable = [];
        const warnings = [];
        protocolBlocks
          .filter((block) => block.type.toLowerCase() === "kernel")
          .forEach((block) => {
            const channels = extractBirdChannels(block.body);
            const families = new Set(channels.map((channel) => channel.family));
            if (!families.has("ipv4") || !families.has("ipv6")) return;
            if (channels.filter((channel) => channel.family === "ipv4").length !== 1 ||
                channels.filter((channel) => channel.family === "ipv6").length !== 1) {
              warnings.push(`Kernel protocol${block.name ? ` "${block.name}"` : ""} has multiple channels for one address family; it was left unchanged for review.`);
              return;
            }
            repairable.push({ block, channels });
          });
        if (!repairable.length) return { config: source, repairs: [], warnings };

        const targets = new Set(repairable.map(({ block }) => block));
        const usedNames = new Set(protocolBlocks
          .filter((block) => !targets.has(block) && block.name)
          .map((block) => block.name.toLowerCase()));
        function uniqueName(base) {
          let name = base;
          let suffix = 2;
          while (usedNames.has(name.toLowerCase())) name = `${base}_${suffix++}`;
          usedNames.add(name.toLowerCase());
          return name;
        }

        const replacements = repairable.map(({ block, channels }) => {
          const sharedBody = blankRanges(block.body, channels.map((channel) => ({
            start: channel.start,
            end: channel.end
          }))).trim();
          const header = source.slice(block.start, block.bodyStart);
          const footer = source.slice(block.bodyEnd, block.end);
          const protocolHeader = header.match(/^([\s\S]*?\bprotocol\s+kernel)(?:\s+[A-Za-z_][A-Za-z0-9_]*)?(\s*\{)$/i);
          if (!protocolHeader) {
            warnings.push(`Kernel protocol${block.name ? ` "${block.name}"` : ""} could not be safely renamed and was left unchanged.`);
            return null;
          }
          const splitBlocks = channels.map((channel) => {
            const name = uniqueName(`${block.name || "kernel"}_${channel.family}`);
            const familyHeader = `${protocolHeader[1].trimEnd()} ${name} ${protocolHeader[2].trimStart()}`;
            const bodyParts = [sharedBody, channel.text.trim()].filter(Boolean);
            const body = bodyParts.map((part) => `    ${part}`).join("\n");
            return `${familyHeader}\n${body}\n${footer}`;
          });
          return {
            start: block.start,
            end: block.end,
            text: splitBlocks.join("\n\n"),
            originalName: block.name
          };
        }).filter(Boolean);
        const chars = source.split("");
        replacements.sort((left, right) => right.start - left.start).forEach(({ start, end, text }) => {
          chars.splice(start, end - start, ...text);
        });
        return {
          config: chars.join(""),
          repairs: replacements.map(({ originalName }) => `Split Kernel protocol${originalName ? ` "${originalName}"` : ""} into separate IPv4 and IPv6 instances.`),
          warnings
        };
      }

      function extractBirdTopLevelStatements(body) {
        const masked = maskBirdCommentsAndStrings(body);
        const statements = [];
        let statementStart = 0;
        let braces = 0;
        let brackets = 0;
        let parentheses = 0;
        for (let index = 0; index < masked.length; index += 1) {
          const character = masked[index];
          if (character === "{") braces += 1;
          else if (character === "}") braces -= 1;
          else if (character === "[") brackets += 1;
          else if (character === "]") brackets -= 1;
          else if (character === "(") parentheses += 1;
          else if (character === ")") parentheses -= 1;
          else if (character === ";" && braces === 0 && brackets === 0 && parentheses === 0) {
            statements.push({
              start: statementStart,
              end: index + 1,
              text: body.slice(statementStart, index + 1),
              maskedText: masked.slice(statementStart, index + 1)
            });
            statementStart = index + 1;
          }
        }
        return statements;
      }

      function repairMixedStaticProtocols(source) {
        const protocolBlocks = extractBirdProtocolBlocks(source);
        const repairable = [];
        const warnings = [];
        protocolBlocks
          .filter((block) => block.type.toLowerCase() === "static")
          .forEach((block) => {
            const statements = extractBirdTopLevelStatements(block.body);
            const clauses = statements
              .map((statement) => {
                const match = statement.maskedText.trim().match(/^ipv([46])\s*;$/i);
                return match ? { ...statement, family: `ipv${match[1]}` } : null;
              })
              .filter(Boolean)
              .concat(extractBirdChannels(block.body));
            const families = new Set(clauses.map((clause) => clause.family));
            if (!families.has("ipv4") || !families.has("ipv6")) return;
            if (clauses.filter((clause) => clause.family === "ipv4").length !== 1 ||
                clauses.filter((clause) => clause.family === "ipv6").length !== 1) {
              warnings.push(`Static protocol${block.name ? ` "${block.name}"` : ""} has multiple channels for one address family; it was left unchanged for review.`);
              return;
            }

            const routes = statements
              .filter((statement) => /^\s*route\b/i.test(statement.maskedText))
              .map((statement) => {
                const match = statement.maskedText.trim().match(/^route\s+(\S+)/i);
                const network = match?.[1] || "";
                const family = (isPrefix(network) || isIp(network))
                  ? (network.includes(":") ? "ipv6" : "ipv4")
                  : "";
                return { ...statement, family };
              });
            if (routes.some((route) => !route.family || !families.has(route.family))) {
              warnings.push(`Static protocol${block.name ? ` "${block.name}"` : ""} has a route that could not be matched safely to an address family; it was left unchanged.`);
              return;
            }
            repairable.push({ block, clauses, routes });
          });
        if (!repairable.length) return { config: source, repairs: [], warnings };

        const targets = new Set(repairable.map(({ block }) => block));
        const usedNames = new Set(protocolBlocks
          .filter((block) => !targets.has(block) && block.name)
          .map((block) => block.name.toLowerCase()));
        function uniqueName(base) {
          let name = base;
          let suffix = 2;
          while (usedNames.has(name.toLowerCase())) name = `${base}_${suffix++}`;
          usedNames.add(name.toLowerCase());
          return name;
        }

        const replacements = repairable.map(({ block, clauses, routes }) => {
          const items = [...clauses, ...routes];
          const sharedBody = blankRanges(block.body, items.map((item) => ({
            start: item.start,
            end: item.end
          }))).trim();
          const header = source.slice(block.start, block.bodyStart);
          const footer = source.slice(block.bodyEnd, block.end);
          const protocolHeader = header.match(/^([\s\S]*?\bprotocol\s+static)(?:\s+[A-Za-z_][A-Za-z0-9_]*)?(\s*\{)$/i);
          if (!protocolHeader) {
            warnings.push(`Static protocol${block.name ? ` "${block.name}"` : ""} could not be safely renamed and was left unchanged.`);
            return null;
          }
          const splitBlocks = clauses.map((clause) => {
            const name = uniqueName(`${block.name || "static"}_${clause.family}`);
            const familyHeader = `${protocolHeader[1].trimEnd()} ${name} ${protocolHeader[2].trimStart()}`;
            const bodyParts = [
              sharedBody,
              clause.text.trim(),
              ...routes.filter((route) => route.family === clause.family).map((route) => route.text.trim())
            ].filter(Boolean);
            const body = bodyParts.map((part) => `    ${part}`).join("\n");
            return `${familyHeader}\n${body}\n${footer}`;
          });
          return {
            start: block.start,
            end: block.end,
            text: splitBlocks.join("\n\n"),
            originalName: block.name
          };
        }).filter(Boolean);
        const chars = source.split("");
        replacements.sort((left, right) => right.start - left.start).forEach(({ start, end, text }) => {
          chars.splice(start, end - start, ...text);
        });
        return {
          config: chars.join(""),
          repairs: replacements.map(({ originalName }) => `Split Static protocol${originalName ? ` "${originalName}"` : ""} into separate IPv4 and IPv6 instances.`),
          warnings
        };
      }

      function repairMixedAddressFamilyProtocols(source) {
        const kernel = repairMixedKernelChannels(source);
        const staticProtocols = repairMixedStaticProtocols(kernel.config);
        return {
          config: staticProtocols.config,
          repairs: [...kernel.repairs, ...staticProtocols.repairs],
          warnings: [...kernel.warnings, ...staticProtocols.warnings]
        };
      }

      function enableBgpMd5ForPasswords(source) {
        const insertions = [];
        const repairs = [];
        extractBirdBgpProtocolBlocks(source).forEach((block) => {
          const body = maskBirdCommentsAndStrings(block.body);
          if (!/\bpassword\b/i.test(body) || /\bauthentication\s+(?:none|md5|ao)\s*;/i.test(body)) return;
          insertions.push(block.bodyStart);
          repairs.push(`Enabled TCP MD5 authentication in BGP protocol${block.name ? ` "${block.name}"` : ""} because it has a password.`);
        });
        const chars = source.split("");
        insertions.sort((left, right) => right - left).forEach((index) => {
          chars.splice(index, 0, "\n    authentication md5;");
        });
        return { config: chars.join(""), repairs };
      }

      function repairImportedBirdConfig(source) {
        const familyRepair = repairMixedAddressFamilyProtocols(source);
        const md5Repair = enableBgpMd5ForPasswords(familyRepair.config);
        return {
          config: md5Repair.config,
          repairs: [...familyRepair.repairs, ...md5Repair.repairs],
          warnings: familyRepair.warnings
        };
      }

      function parseGeneratedBird3Config(source) {
        const warnings = new Set();
        const removals = [];
        const masked = maskBirdCommentsAndStrings(source);
        const routerIds = [...masked.matchAll(/\brouter\s+id\s+([^;]+);/ig)];
        if (routerIds.length !== 1) throw new Error("Expected exactly one router ID from a builder-generated BIRD 3 config.");
        const routerId = routerIds[0][1].trim();
        if (!isIpv4(routerId)) throw new Error(`Router ID "${routerId}" is not a valid IPv4 address.`);
        removals.push({ start: routerIds[0].index, end: routerIds[0].index + routerIds[0][0].length });

        const logStatements = [...masked.matchAll(/\blog\s+([^;]+);/ig)];
        if (logStatements.length > 1) throw new Error("Multiple log statements cannot be represented in the guided form.");
        let logTarget = "";
        if (logStatements.length) {
          logTarget = logStatements[0][1].trim();
          if (!["syslog all", "stderr all"].includes(logTarget)) {
            warnings.add("A custom log statement was kept in Additional BIRD 3 statements.");
          } else {
            removals.push({ start: logStatements[0].index, end: logStatements[0].index + logStatements[0][0].length });
          }
        }

        const metadataMarker = /^\s*#\s*BIRD builder metadata:\s*announced-prefixes-v1\s*$/im.test(source);
        const metadataPrefixes = [...source.matchAll(/^\s*#\s*BIRD builder announced-prefix:\s*(\S+)\s*$/gim)]
          .map((match) => match[1]);
        if (metadataPrefixes.some((prefix) => !isPrefix(prefix))) {
          throw new Error("The builder's announced-prefix metadata contains an invalid prefix.");
        }
        if (metadataMarker) {
          const metadataMatches = [...source.matchAll(/^\s*#\s*BIRD builder metadata:\s*announced-prefixes-v1\s*$(?:\r?\n)?|^\s*#\s*BIRD builder announced-prefix:\s*\S+\s*$(?:\r?\n)?/gim)];
          metadataMatches.forEach((match) => removals.push({ start: match.index, end: match.index + match[0].length }));
        }

        const filters = new Map();
        const filterBlocks = extractBirdFilterBlocks(source);
        filterBlocks.forEach((block) => {
          if (filters.has(block.name)) throw new Error(`Duplicate filter "${block.name}" was found.`);
          const exportMatch = /^builder_(.+)_export_(ipv4|ipv6)$/i.exec(block.name);
          const importMatch = /^builder_(.+)_import_policy$/i.exec(block.name);
          if (exportMatch) {
            const body = block.body.replace(/^\s+|\s+$/g, "");
            const match = body.match(/^if\s+net\s+~\s*\[\s*([^\]]+?)\s*\]\s+then\s+accept\s*;\s*reject\s*;$/i);
            const prefixes = match ? [...new Set(match[1].split(",").map((prefix) => prefix.trim()))] : [];
            const family = exportMatch[2].toLowerCase();
            if (!match || !prefixes.length || prefixes.some((prefix) => !isPrefix(prefix) ||
                (prefix.includes(":") ? "ipv6" : "ipv4") !== family)) {
              filters.set(block.name, { type: "export", valid: false, family, prefixes: [] });
            } else {
              filters.set(block.name, { type: "export", valid: true, family, prefixes: prefixes.sort() });
            }
          } else if (importMatch) {
            const match = block.body.trim().match(/^bgp_local_pref\s*=\s*(\d+)\s*;\s*accept\s*;$/i);
            const preference = match ? Number(match[1]) : NaN;
            filters.set(block.name, {
              type: "import",
              valid: Number.isInteger(preference) && preference <= 4294967295,
              preference
            });
          }
        });

        const protocolBlocks = extractBirdProtocolBlocks(source);
        const singletonTypes = new Set(["device", "direct", "bfd", "kernel", "static"]);
        const singletonCounts = new Map();
        const peerExportPolicies = new Map();
        const settings = {
          routerId,
          logTarget,
          device: { enabled: false, scanTime: "10" },
          direct: { enabled: false, interface: "*", ipv4: true, ipv6: true },
          bfd: { enabled: false, interface: "*", minRx: "100", minTx: "100", idleTx: "500", multiplier: "3" },
          kernel: { enabled: false, ipv4: true, ipv6: false, import: "none", export: "all" },
          static: { enabled: false, ipv4: true, ipv6: true, routes: "" },
          peers: [],
          sessions: [],
          announcedPrefixes: [],
          extraStatements: ""
        };
        const kernelFamilies = new Set();
        const kernelPolicies = new Set();
        const staticFamilies = new Set();
        const staticRoutes = [];
        const peerBlocks = protocolBlocks.filter((block) => block.type.toLowerCase() === "bgp");

        function parsePolicyChannel(channel, direction, restrictUnrestrictedExport = true) {
          const match = channel.text.match(/^\s*ipv[46]\s*\{([\s\S]*)\}\s*;\s*$/i);
          if (!match) throw new Error(`Could not read the ${channel.family} channel.`);
          const channelBody = match[1];
          const expression = direction === "import"
            ? /\bimport\s+(all|none|filter\s+([A-Za-z_][A-Za-z0-9_]*))\s*;/i
            : /\bexport\s+(all|none|filter\s+([A-Za-z_][A-Za-z0-9_]*))\s*;/i;
          const policies = [...channelBody.matchAll(new RegExp(expression.source, "ig"))];
          if (policies.length !== 1) throw new Error(`The ${channel.family} channel needs exactly one ${direction} policy.`);
          const residual = channelBody.replace(/\b(?:import|export)\s+(?:all|none|filter\s+[A-Za-z_][A-Za-z0-9_]*)\s*;/ig, "").trim();
          if (residual) throw new Error(`The ${channel.family} BGP channel has settings not supported by the guided importer.`);
          const value = policies[0][1].toLowerCase();
          const filterName = policies[0][2] || "";
          if (value.startsWith("filter")) return { mode: "filter", filterName };
          if (value === "all" && direction === "export" && restrictUnrestrictedExport) {
            throw new Error("Unrestricted BGP export cannot be imported into guided mode. Use native mode or replace it with an allow-list first.");
          }
          return { mode: value, filterName: "" };
        }

        protocolBlocks.forEach((block) => {
          const type = block.type.toLowerCase();
          if (type === "bgp") return;
          if (!singletonTypes.has(type) || (block.name && !["kernel", "static"].includes(type))) return;
          const count = (singletonCounts.get(type) || 0) + 1;
          singletonCounts.set(type, count);
          if (count > 1 && !["kernel", "static"].includes(type)) throw new Error(`Multiple ${type} protocols cannot be represented by the guided form.`);
          const body = block.body;
          const bodyMasked = maskBirdCommentsAndStrings(body);
          const channels = extractBirdChannels(body);
          const families = {
            ipv4: /\bipv4\s*;/i.test(bodyMasked) || channels.some((channel) => channel.family === "ipv4"),
            ipv6: /\bipv6\s*;/i.test(bodyMasked) || channels.some((channel) => channel.family === "ipv6")
          };
          let residual = body;
          if (channels.length) residual = blankRanges(residual, channels.map((channel) => ({ start: channel.start, end: channel.end })));

          if (type === "device") {
            const scan = bodyMasked.match(/\bscan\s+time\s+(\d+)\s*;/i);
            if (!scan) throw new Error("The Device protocol is not in a guided-builder format.");
            if (Number(scan[1]) < 1 || Number(scan[1]) > 3600) throw new Error("The Device scan interval is outside the guided form's supported range.");
            settings.device = { enabled: true, scanTime: scan[1] };
            residual = residual.replace(/\bscan\s+time\s+\d+\s*;/i, "");
          } else if (type === "direct") {
            const iface = body.match(/\binterface\s+"((?:\\.|[^"\\])*)"\s*;/i);
            if (!iface) throw new Error("The Direct protocol has no supported interface setting.");
            const interfaceName = iface[1].replace(/\\(["\\])/g, "$1");
            if (!interfaceName || /["\r\n]/.test(interfaceName)) throw new Error("The Direct interface name cannot be represented safely in the guided form.");
            settings.direct = {
              enabled: true,
              interface: interfaceName,
              ipv4: families.ipv4,
              ipv6: families.ipv6
            };
            if (!families.ipv4 && !families.ipv6) throw new Error("The Direct protocol has no enabled address families.");
            residual = residual.replace(/\binterface\s+"[^"]*"\s*;/i, "");
            residual = residual.replace(/\bipv[46]\s*;/ig, "");
          } else if (type === "kernel") {
            const channelPolicies = channels.map((channel) => ({
              family: channel.family,
              import: parsePolicyChannel(channel, "import"),
              export: parsePolicyChannel(channel, "export", false)
            }));
            if (!channelPolicies.length) throw new Error("The Kernel protocol has no supported address-family channels.");
            channelPolicies.forEach((channel) => {
              if (kernelFamilies.has(channel.family)) throw new Error(`Multiple Kernel protocols define the ${channel.family} family.`);
              kernelFamilies.add(channel.family);
              kernelPolicies.add(`${channel.import.mode}|${channel.import.filterName}|${channel.export.mode}|${channel.export.filterName}`);
            });
            if (new Set(channelPolicies.map((channel) => `${channel.import.mode}|${channel.export.mode}`)).size > 1) {
              throw new Error("Kernel import/export policies differ by address family and cannot be represented by one guided setting.");
            }
            if (channelPolicies.some((channel) => channel.import.mode === "filter" || channel.export.mode === "filter")) {
              throw new Error("Kernel filters cannot be represented by the guided import/export selectors.");
            }
            if (!settings.kernel.enabled) {
              settings.kernel.ipv4 = false;
              settings.kernel.ipv6 = false;
            }
            settings.kernel.enabled = true;
            settings.kernel.ipv4 ||= channelPolicies.some((channel) => channel.family === "ipv4");
            settings.kernel.ipv6 ||= channelPolicies.some((channel) => channel.family === "ipv6");
            settings.kernel.import = channelPolicies[0].import.mode;
            settings.kernel.export = channelPolicies[0].export.mode;
          } else if (type === "static") {
            const routes = [...bodyMasked.matchAll(/\broute\s+([^;]+)\s*;/ig)].map((match) => match[1].trim());
            routes.forEach((route) => {
              const match = route.match(/^(\S+)\s+(?:(?:via)\s+(\S+)|(blackhole|unreachable|prohibit))$/i);
              if (!match || !isPrefix(match[1]) || (match[2] && !isIp(match[2]))) {
                throw new Error(`Static route "${route}" cannot be represented by the guided form.`);
              }
              const family = match[1].includes(":") ? "ipv6" : "ipv4";
              if (!families[family]) throw new Error(`${match[1]} is missing its matching static address family.`);
            });
            const enabledFamilies = ["ipv4", "ipv6"].filter((family) => families[family]);
            enabledFamilies.forEach((family) => {
              if (staticFamilies.has(family)) throw new Error(`Multiple Static protocols define the ${family} family.`);
              staticFamilies.add(family);
            });
            if (!settings.static.enabled) {
              settings.static.ipv4 = false;
              settings.static.ipv6 = false;
            }
            settings.static.enabled = true;
            settings.static.ipv4 ||= families.ipv4;
            settings.static.ipv6 ||= families.ipv6;
            staticRoutes.push(...routes);
            settings.static.routes = staticRoutes.join("\n");
            residual = residual.replace(/\broute\s+[^;]+\s*;/ig, "");
            residual = residual.replace(/\bipv[46]\s*;/ig, "");
          } else if (type === "bfd") {
            const iface = body.match(/\binterface\s+"((?:\\.|[^"\\])*)"\s*\{([\s\S]*?)\}\s*;/i);
            if (!iface) throw new Error("The BFD protocol is not in a guided-builder format.");
            const timerBody = iface[2];
            const values = {
              minRx: /\bmin\s+rx\s+interval\s+(\d+)\s+ms\s*;/i.exec(timerBody)?.[1],
              minTx: /\bmin\s+tx\s+interval\s+(\d+)\s+ms\s*;/i.exec(timerBody)?.[1],
              idleTx: /\bidle\s+tx\s+interval\s+(\d+)\s+ms\s*;/i.exec(timerBody)?.[1],
              multiplier: /\bmultiplier\s+(\d+)\s*;/i.exec(timerBody)?.[1]
            };
            if (Object.values(values).some((value) => !value)) throw new Error("One or more BFD timers could not be read.");
            const interfaceName = iface[1].replace(/\\(["\\])/g, "$1");
            if (!interfaceName || /["\r\n]/.test(interfaceName)) throw new Error("The BFD interface name cannot be represented safely in the guided form.");
            let timerResidual = maskBirdCommentsAndStrings(timerBody);
            [
              /\bmin\s+rx\s+interval\s+\d+\s+ms\s*;/i,
              /\bmin\s+tx\s+interval\s+\d+\s+ms\s*;/i,
              /\bidle\s+tx\s+interval\s+\d+\s+ms\s*;/i,
              /\bmultiplier\s+\d+\s*;/i
            ].forEach((pattern) => { timerResidual = timerResidual.replace(pattern, ""); });
            if (timerResidual.trim()) throw new Error("The BFD interface block contains settings not supported by the guided importer.");
            if (Number(values.minRx) < 1 || Number(values.minRx) > 60000 ||
                Number(values.minTx) < 1 || Number(values.minTx) > 60000 ||
                Number(values.idleTx) < 1 || Number(values.idleTx) > 60000 ||
                Number(values.multiplier) < 1 || Number(values.multiplier) > 255) {
              throw new Error("One or more BFD timer values are outside the guided form's supported range.");
            }
            settings.bfd = {
              enabled: true,
              interface: interfaceName,
              ...values
            };
            residual = residual.replace(/\binterface\s+"[^"]*"\s*\{[\s\S]*?\}\s*;/i, "");
          }
          if (maskBirdCommentsAndStrings(residual).trim()) throw new Error(`The ${type} protocol contains settings not supported by the guided importer.`);
          removals.push({ start: block.start, end: block.end });
        });
        if (kernelPolicies.size > 1) {
          throw new Error("Kernel import/export policies differ by address family and cannot be represented by one guided setting.");
        }

        const referencedFilters = new Set();
        const familyPrefixes = { ipv4: null, ipv6: null };
        const seenPeerNames = new Set();
        peerBlocks.forEach((block) => {
          const name = block.name;
          if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`BGP protocol "${name}" has an invalid guided-builder name.`);
          if (seenPeerNames.has(name)) throw new Error(`Duplicate BGP protocol name "${name}" cannot be imported into guided mode.`);
          seenPeerNames.add(name);
          const body = block.body;
          const bodyMasked = maskBirdCommentsAndStrings(body);
          const localAsMatches = [...bodyMasked.matchAll(/\blocal\s+as\s+(\d+)\s*;/ig)];
          const neighbors = [...bodyMasked.matchAll(/\bneighbor\s+([^\s;]+)\s+as\s+(\d+)\s*;/ig)];
          if (localAsMatches.length !== 1 || neighbors.length !== 1) {
            warnings.add(`${name}: local-AS or neighbor syntax is not supported by guided fields; this protocol is available as a custom session in its original position.`);
            let customStart = block.start;
            const protocolLineStart = source.lastIndexOf("\n", block.start - 1) + 1;
            if (protocolLineStart > 0) {
              const commentLineEnd = protocolLineStart - 1;
              const commentLineStart = source.lastIndexOf("\n", commentLineEnd - 1) + 1;
              const precedingLine = source.slice(commentLineStart, commentLineEnd).trim();
              if (/^#\s*(upstream|ix peer|ix route server|bilateral peer|customer|other)(?:\s+-\s*(.*))?$/i.test(precedingLine)) {
                customStart = commentLineStart;
              }
            }
            settings.sessions.push({
              type: "custom",
              name,
              config: source.slice(customStart, block.end)
            });
            removals.push({ start: customStart, end: block.end });
            return;
          }
          const address = neighbors[0][1];
          if (!isIp(address)) throw new Error(`${name}: neighbor address "${address}" is not supported.`);
          const localAs = Number(localAsMatches[0][1]);
          const neighborAs = Number(neighbors[0][2]);
          if (![localAs, neighborAs].every((asn) => Number.isInteger(asn) && asn > 0 && asn <= 4294967295)) {
            throw new Error(`${name}: local and neighbor AS numbers must be valid 32-bit ASNs.`);
          }
          const sourceAddress = /\bsource\s+address\s+([^\s;]+)\s*;/i.exec(body)?.[1] || "";
          const passwordMatch = /\bpassword\s+"((?:\\.|[^"\\])*)"\s*;/i.exec(body);
          const password = passwordMatch?.[1].replace(/\\(["\\])/g, "$1") || "";
          const authenticationMatches = [...body.matchAll(/\bauthentication\s+(none|md5|ao)\s*;/ig)];
          if (authenticationMatches.length > 1) throw new Error(`${name}: multiple BGP authentication settings cannot be imported.`);
          const authentication = authenticationMatches[0]?.[1].toLowerCase() || "";
          if (authentication === "ao") throw new Error(`${name}: TCP-AO authentication is not supported by the guided BGP form. Keep this config in native mode.`);
          if (authentication === "md5" && !password) throw new Error(`${name}: MD5 authentication requires a password.`);
          if (authentication === "none" && password) {
            warnings.add(`${name}: authentication none was changed to TCP MD5 because a password is configured in the guided form.`);
          }
          const multihopMatch = /\bmultihop(?:\s+(\d+))?\s*;/i.exec(body);
          const bfd = /\bbfd\s*;/i.test(body);
          if (multihopMatch?.[1] && (Number(multihopMatch[1]) < 2 || Number(multihopMatch[1]) > 255)) {
            throw new Error(`${name}: multihop TTL is outside the guided form's supported range.`);
          }
          if (sourceAddress && !isIp(sourceAddress)) throw new Error(`${name}: source address "${sourceAddress}" is invalid.`);
          if (password && (password.length > 80 || /[^\x20-\x7e]/.test(password))) {
            throw new Error(`${name}: password is outside the guided form's supported range.`);
          }

          const channels = extractBirdChannels(body);
          if (!channels.length) throw new Error(`${name}: no supported IPv4 or IPv6 BGP channels were found.`);
          if (new Set(channels.map((channel) => channel.family)).size !== channels.length) {
            throw new Error(`${name}: duplicate address-family channels cannot be imported.`);
          }
          const channelPolicies = channels.map((channel) => ({
            family: channel.family,
            import: parsePolicyChannel(channel, "import"),
            export: parsePolicyChannel(channel, "export")
          }));

          let localPref = "";
          const importedModes = [];
          const familyLocalPrefs = [];
          channelPolicies.forEach((channel) => {
            if (channel.import.mode === "filter") {
              const importedFilter = filters.get(channel.import.filterName);
              if (channel.import.filterName === `builder_${name}_import_policy` &&
                  importedFilter?.type === "import" && importedFilter.valid) {
                referencedFilters.add(channel.import.filterName);
                if (localPref && localPref !== String(importedFilter.preference)) {
                  throw new Error(`${name}: local-preference values differ by address family.`);
                }
                localPref = String(importedFilter.preference);
                importedModes.push("all");
                familyLocalPrefs.push(localPref);
              } else {
                warnings.add(`${name}: custom import filter was not mapped; import is set to none for review.`);
                importedModes.push("none");
                familyLocalPrefs.push("");
              }
            } else {
              importedModes.push(channel.import.mode);
              familyLocalPrefs.push("");
            }
          });
          if (new Set(importedModes).size > 1) {
            throw new Error(`${name}: import policies differ by address family and cannot be represented by one guided setting.`);
          }
          if (new Set(familyLocalPrefs).size > 1) {
            throw new Error(`${name}: local-preference policies differ by address family and cannot be represented by one guided setting.`);
          }

          const peerExports = [];
          channelPolicies.forEach((channel) => {
            const policy = channel.export;
            if (policy.mode !== "filter") {
              peerExports.push({ family: channel.family, mode: policy.mode });
              return;
            }
            const expectedName = `builder_${name}_export_${channel.family}`;
            const exportFilter = filters.get(policy.filterName);
            if (policy.filterName !== expectedName || exportFilter?.type !== "export" || !exportFilter.valid) {
              throw new Error(`${name}: export filter "${policy.filterName}" is not a recognized strict allow-list. Keep this config in native mode or review the filter manually.`);
            }
            referencedFilters.add(policy.filterName);
            const prefixes = exportFilter.prefixes;
            const current = familyPrefixes[channel.family];
            if (current && JSON.stringify(current) !== JSON.stringify(prefixes)) {
              throw new Error(`Export allow-lists differ between BGP sessions for ${channel.family}. Guided mode uses one shared list; align the filters or keep this config in native mode.`);
            }
            familyPrefixes[channel.family] = prefixes;
            peerExports.push({ family: channel.family, mode: "announced" });
          });
          if (peerExports.some((policy) => policy.mode === "none") &&
              peerExports.some((policy) => policy.mode === "announced")) {
            for (const policy of peerExports) {
              if (policy.mode === "none" && familyPrefixes[policy.family]?.length) {
                throw new Error(`${name}: this config has a per-family export exception that guided mode cannot represent. Keep it in native mode or make the policy uniform.`);
              }
            }
            peerExportPolicies.set(name, peerExports);
          }
          const exportMode = peerExports.some((policy) => policy.mode === "announced") ? "announced" : "none";
          const localAsText = String(localAs);
          const neighborAsText = String(neighborAs);
          const prefix = source.slice(0, block.start).trimEnd().split(/\r?\n/).at(-1) || "";
          const roleMatch = prefix.match(/^#\s*(upstream|ix peer|ix route server|bilateral peer|customer|other)(?:\s+-\s*(.*))?$/i);
          const roleValues = {
            upstream: "upstream",
            "ix peer": "ix-peer",
            "ix route server": "route-server",
            "bilateral peer": "peer",
            customer: "customer",
            other: "other"
          };
          const role = roleMatch ? roleValues[roleMatch[1].toLowerCase()] : inferRole(name);
          const group = roleMatch?.[2] || "";
          if (roleMatch) {
            const protocolLineStart = source.lastIndexOf("\n", block.start - 1) + 1;
            const commentLineStart = source.lastIndexOf("\n", protocolLineStart - 2) + 1;
            removals.push({ start: commentLineStart, end: protocolLineStart });
          }

          let base = blankRanges(body,
            channels.map((channel) => ({ start: channel.start, end: channel.end })));
          [
            /\blocal\s+as\s+\d+\s*;/i,
            /\bneighbor\s+[^\s;]+\s+as\s+\d+\s*;/i,
            /\bsource\s+address\s+[^\s;]+\s*;/i,
            /\bauthentication\s+(?:none|md5)\s*;/i,
            /\bpassword\s+"(?:\\.|[^"\\])*"\s*;/i,
            /\bmultihop(?:\s+\d+)?\s*;/i,
            /\bbfd\s*;/i
          ].forEach((pattern) => { base = base.replace(pattern, ""); });
          if (maskBirdCommentsAndStrings(base).trim()) throw new Error(`${name}: the protocol contains settings not supported by the guided importer.`);

          const peer = {
            role,
            group,
            name,
            localAs: localAsText,
            address,
            neighborAs: neighborAsText,
            source: sourceAddress,
            password,
            ipv4: channelPolicies.some((channel) => channel.family === "ipv4"),
            ipv6: channelPolicies.some((channel) => channel.family === "ipv6"),
            import: importedModes[0],
            export: exportMode,
            multihop: Boolean(multihopMatch),
            bfd,
            ttl: multihopMatch?.[1] || "64",
            localPref
          };
          settings.peers.push(peer);
          settings.sessions.push({ type: "guided", peer });
          removals.push({ start: block.start, end: block.end });
        });

        const metadataSet = [...new Set(metadataPrefixes)].sort();
        const recoveredPrefixes = [...new Set([
          ...(familyPrefixes.ipv4 || []),
          ...(familyPrefixes.ipv6 || [])
        ])].sort();
        if (metadataMarker) {
          const families = {
            ipv4: metadataSet.filter((prefix) => !prefix.includes(":")),
            ipv6: metadataSet.filter((prefix) => prefix.includes(":"))
          };
          for (const family of ["ipv4", "ipv6"]) {
            const referenced = familyPrefixes[family];
            if (referenced && JSON.stringify([...referenced].sort()) !== JSON.stringify(families[family])) {
              throw new Error(`The ${family} export filters do not match the builder's shared-prefix metadata. Review the config before importing.`);
            }
          }
          settings.announcedPrefixes = metadataSet;
        } else {
          settings.announcedPrefixes = recoveredPrefixes;
          if (recoveredPrefixes.length) {
            warnings.add("The shared list was recovered from active BGP export filters. Prefixes not used by an exporting session are not present in older configs and cannot be recovered.");
          }
        }
        if (!metadataMarker && settings.peers.length === 0) {
          warnings.add("This config has no active BGP export filters, so no shared announced-prefix list could be recovered.");
        }
        if (metadataMarker && metadataPrefixes.length !== metadataSet.length) warnings.add("Duplicate prefix entries in builder metadata were deduplicated.");
        settings.announcedPrefixesKnown = metadataMarker || recoveredPrefixes.length > 0;

        settings.peers.forEach((peer) => {
          const policies = peerExportPolicies.get(peer.name) || [];
          if (peer.export === "announced" && policies.some((policy) => policy.mode === "none" &&
              settings.announcedPrefixes.some((prefix) =>
                (prefix.includes(":") ? "ipv6" : "ipv4") === policy.family
              ))) {
            throw new Error(`${peer.name}: its per-family export policy differs from the shared allow-list and cannot be represented safely in guided mode.`);
          }
          if (peer.export !== "announced") return;
          for (const channel of ["ipv4", "ipv6"]) {
            if (peer[channel] && !familyPrefixes[channel]?.length && settings.announcedPrefixes.some((prefix) =>
              (prefix.includes(":") ? "ipv6" : "ipv4") === channel
            )) {
              throw new Error(`${peer.name}: the shared list has ${channel} prefixes missing from its export filter.`);
            }
          }
        });
        if (settings.peers.some((peer) => peer.bfd) && !settings.bfd.enabled) {
          throw new Error("A BGP session enables BFD, but no BFD protocol is present.");
        }

        const referencedFilterRanges = filterBlocks
          .filter((block) => referencedFilters.has(block.name))
          .map((block) => ({ start: block.start, end: block.end }));
        removals.push(...referencedFilterRanges);
        const extras = blankRanges(source, removals)
          .split(/\r?\n/)
          .filter((line) => line.trim())
          .join("\n")
          .trim();
        settings.extraStatements = extras;
        if (extras) warnings.add("Unrecognized top-level statements were preserved in Additional BIRD 3 statements; review them for conflicts before deployment.");
        return { ...settings, warnings: [...warnings] };
      }

      function normalizeBirdWhitespace(text) {
        let result = "";
        let quote = "";
        let escaped = false;
        let pendingSpace = false;
        for (const character of text) {
          if (quote) {
            if (pendingSpace) result += " ";
            pendingSpace = false;
            result += character;
            if (escaped) escaped = false;
            else if (character === "\\") escaped = true;
            else if (character === quote) quote = "";
          } else if (character === '"' || character === "'") {
            if (pendingSpace) result += " ";
            pendingSpace = false;
            quote = character;
            result += character;
          } else if (/\s/.test(character)) {
            pendingSpace = true;
          } else {
            if (pendingSpace) result += " ";
            pendingSpace = false;
            result += character;
          }
        }
        return result.trim();
      }

      function mergeBird2ProtocolChannels(existing, incoming, warnings) {
        const existingBlocks = extractBirdProtocolBlocks(existing);
        const incomingBlocks = extractBirdProtocolBlocks(incoming);
        const additions = new Map();
        const removals = [];
        incomingBlocks.forEach((incomingBlock) => {
          const incomingChannels = extractBirdChannels(incomingBlock.body);
          if (!incomingChannels.length) return;
          const isBgp = incomingBlock.type.toLowerCase() === "bgp";
          const neighbor = isBgp
            ? /\bneighbor\s+([^\s;]+)\s+as\s+(\d+)\s*;/i.exec(maskBirdCommentsAndStrings(incomingBlock.body))
            : null;
          if (isBgp && !neighbor) return;
          const identity = neighbor ? `${neighbor[1].toLowerCase()}|${neighbor[2]}` : "";
          const incomingBase = incomingBlock.body.split("");
          incomingChannels.slice().reverse().forEach((channel) => incomingBase.splice(channel.start, channel.end - channel.start, ""));
          const normalizedIncomingBase = normalizeBirdWhitespace(incomingBase.join(""));
          const match = existingBlocks.find((existingBlock) => {
            if (existingBlock.type.toLowerCase() !== incomingBlock.type.toLowerCase()) return false;
            if (isBgp) {
              const existingNeighbor = /\bneighbor\s+([^\s;]+)\s+as\s+(\d+)\s*;/i.exec(maskBirdCommentsAndStrings(existingBlock.body));
              if (!existingNeighbor || `${existingNeighbor[1].toLowerCase()}|${existingNeighbor[2]}` !== identity) return false;
            } else if (existingBlock.name !== incomingBlock.name) return false;
            const existingChannels = extractBirdChannels(existingBlock.body);
            if (!existingChannels.length) return false;
            const existingFamilies = new Set(existingChannels.map((channel) => channel.family));
            if (incomingChannels.some((channel) => existingFamilies.has(channel.family))) return false;
            const existingBase = existingBlock.body.split("");
            existingChannels.slice().reverse().forEach((channel) => existingBase.splice(channel.start, channel.end - channel.start, ""));
            return normalizeBirdWhitespace(existingBase.join("")) === normalizedIncomingBase;
          });
          if (!match) return;
          if (!additions.has(match)) additions.set(match, []);
          additions.get(match).push(...incomingChannels.map((channel) => channel.text));
          removals.push(incomingBlock);
          const families = incomingChannels.map((channel) => channel.family.toUpperCase()).join(", ");
          const description = isBgp
            ? `for neighbor ${neighbor[1]} into existing BGP protocol${match.name ? ` "${match.name}"` : ""}`
            : `into existing ${match.type} protocol${match.name ? ` "${match.name}"` : ""}`;
          warnings.push(`Merged ${families} channel${incomingChannels.length === 1 ? "" : "s"} ${description}.`);
        });

        const existingChars = existing.split("");
        [...additions.entries()].sort((left, right) => right[0].bodyEnd - left[0].bodyEnd).forEach(([block, channels]) => {
          existingChars.splice(block.bodyEnd, 0, "\n", ...channels.join("\n").split(""), "\n");
        });
        const incomingChars = incoming.split("");
        removals.sort((left, right) => right.start - left.start).forEach((block) => {
          for (let index = block.start; index < block.end; index += 1) {
            if (incomingChars[index] !== "\n") incomingChars[index] = " ";
          }
        });
        return { existing: existingChars.join(""), incoming: incomingChars.join("") };
      }

      function combineBird2Configs(existing, incoming) {
        const warnings = [];
        let existingMasked = maskBirdCommentsAndStrings(existing);
        let incomingMasked = maskBirdCommentsAndStrings(incoming);
        const routerIdPattern = /\brouter\s+id\s+([^;]+);/ig;
        const existingRouterIds = [...existingMasked.matchAll(routerIdPattern)];
        const incomingRouterIds = [...incomingMasked.matchAll(routerIdPattern)];
        if (existingRouterIds.length && incomingRouterIds.length) {
          if (existingRouterIds[0][1].trim() !== incomingRouterIds[0][1].trim()) {
            warnings.push(`Router ID "${incomingRouterIds[0][1].trim()}" differed from the existing draft; the existing router ID was kept.`);
          }
          const chars = incoming.split("");
          incomingRouterIds.forEach((match) => {
            for (let index = match.index; index < match.index + match[0].length; index += 1) {
              if (chars[index] !== "\n") chars[index] = " ";
            }
          });
          incoming = chars.join("");
        }

        const merged = mergeBird2ProtocolChannels(existing, incoming, warnings);
        existing = merged.existing;
        incoming = merged.incoming;
        existingMasked = maskBirdCommentsAndStrings(existing);
        incomingMasked = maskBirdCommentsAndStrings(incoming);

        const protocolSignatures = new Set(
          extractBirdProtocolBlocks(existing).map((block) =>
            `${block.type.toLowerCase()}|${block.name.toLowerCase()}|${normalizeBirdWhitespace(block.body)}`
          )
        );
        const duplicateBlocks = [];
        extractBirdProtocolBlocks(incoming).forEach((block) => {
          const signature = `${block.type.toLowerCase()}|${block.name.toLowerCase()}|${normalizeBirdWhitespace(block.body)}`;
          if (protocolSignatures.has(signature)) {
            duplicateBlocks.push(block);
            warnings.push(`Duplicate identical ${block.type} protocol${block.name ? ` "${block.name}"` : ""} was included only once.`);
          } else {
            protocolSignatures.add(signature);
          }
        });
        if (duplicateBlocks.length) {
          const chars = incoming.split("");
          duplicateBlocks.sort((left, right) => right.start - left.start).forEach((block) => {
            for (let index = block.start; index < block.end; index += 1) {
              if (chars[index] !== "\n") chars[index] = " ";
            }
          });
          incoming = chars.join("");
          incomingMasked = maskBirdCommentsAndStrings(incoming);
        }

        const protocolPattern = /\bprotocol\s+[A-Za-z_][A-Za-z0-9_]*(?:\s+([A-Za-z_][A-Za-z0-9_]*))?\s*\{/ig;
        const usedNames = new Set(
          [...maskBirdCommentsAndStrings(existing).matchAll(protocolPattern)]
            .map((match) => match[1])
            .filter(Boolean)
        );
        const incomingProtocols = [...maskBirdCommentsAndStrings(incoming).matchAll(protocolPattern)];
        const replacements = [];
        incomingProtocols.forEach((match) => {
          const name = match[1];
          if (!name) return;
          let replacement = name;
          let suffix = 2;
          while (usedNames.has(replacement)) replacement = `${name}_${suffix++}`;
          usedNames.add(replacement);
          if (replacement !== name) {
            const start = match.index + match[0].lastIndexOf(name);
            replacements.push({ start, name, replacement });
            warnings.push(`Protocol "${name}" was renamed to "${replacement}" to avoid a duplicate name.`);
          }
        });
        if (replacements.length) {
          const chars = incoming.split("");
          replacements.reverse().forEach(({ start, name, replacement }) => {
            chars.splice(start, name.length, ...replacement);
          });
          incoming = chars.join("");
        }

        const existingNeighbors = new Set(
          [...existingMasked.matchAll(/\bneighbor\s+([^\s;]+)\s+as\s+\d+\s*;/ig)]
            .map((match) => match[1].toLowerCase())
        );
        const duplicateNeighbors = new Set(
          [...incomingMasked.matchAll(/\bneighbor\s+([^\s;]+)\s+as\s+\d+\s*;/ig)]
            .map((match) => match[1])
            .filter((address) => existingNeighbors.has(address.toLowerCase()))
        );
        duplicateNeighbors.forEach((address) => {
          warnings.push(`Neighbor ${address} appears in both drafts. Review whether its IPv4/IPv6 channels should be combined into one BGP protocol.`);
        });

        return {
          config: `${existing.trimEnd()}\n\n${incoming.trim()}\n`,
          warnings
        };
      }

      function loadNativeBird3Config(sourceText) {
        const existingNative = $("nativeConfig").value;
        const appending = $("appendTranslations").checked && Boolean(existingNative.trim());
        const combined = appending
          ? combineBird2Configs(existingNative, sourceText)
          : { config: sourceText.endsWith("\n") ? sourceText : `${sourceText}\n`, warnings: [] };
        const repaired = repairImportedBirdConfig(combined.config);
        $("nativeConfig").value = repaired.config;
        $("configMode").value = "native";
        syncConfigMode();
        generate();
        const notes = [
          appending
            ? `Added this full BIRD 3 config to the existing native draft (${sourceText.split(/\r?\n/).length} source lines).`
            : `Loaded the full BIRD 3 config into the native editor (${sourceText.split(/\r?\n/).length} lines).`,
          ...combined.warnings,
          ...repaired.repairs,
          ...repaired.warnings,
          repaired.repairs.length
            ? "Review the automatic protocol repairs, then validate the full config with the target BIRD 3 parser."
            : "No automatic protocol repairs were needed. Review and validate the full config with the target BIRD 3 parser."
        ];
        showTranslationResult(notes.join("\n"), Boolean(combined.warnings.length || repaired.warnings.length));
      }

      function translateConfig() {
        const sourceText = $("sourceConfig").value;
        const source = sourceText.trim();
        if (!source) {
          showTranslationResult("Paste a source configuration first.", true);
          return;
        }
        try {
          if ($("sourceFormat").value === "bird3-native" ||
              ($("sourceFormat").value === "bird3-builder" &&
               !/^\s*#\s*BIRD builder metadata:\s*announced-prefixes-v1\s*$/im.test(sourceText))) {
            loadNativeBird3Config(sourceText);
            return;
          }
          if ($("sourceFormat").value === "bird3-builder") {
            const parsed = parseGeneratedBird3Config(sourceText);
            const warnings = new Set(parsed.warnings);
            const importFormat = "bird3-builder";
            const importedSessions = parsed.sessions || parsed.peers.map((peer) => ({ type: "guided", peer }));
            const appendTranslations = $("appendTranslations").checked;
            const currentSessions = [...document.querySelectorAll("#bgpPeers .peer-session")];
            const replacingImports = (card) => card.dataset.imported && card.dataset.importedFrom === importFormat;
            const previousImports = currentSessions.filter(replacingImports);
            const retainedSessions = currentSessions.filter((card) =>
              (appendTranslations || !replacingImports(card)) &&
              (card.dataset.imported || !isInitialPeerPlaceholder(card))
            );
            const incomingPrefixes = parsed.announcedPrefixesKnown
              ? parsed.announcedPrefixes
              : getAnnouncedPrefixes();
            const retainedAnnouncingSession = retainedSessions.some((card) =>
              card.dataset.sessionKind !== "custom" &&
              card.querySelector('[data-field="export"]').value === "announced"
            );
            const normalizedPrefixes = (prefixes) => [...new Set(prefixes)].sort();
            if (retainedAnnouncingSession &&
                JSON.stringify(normalizedPrefixes(getAnnouncedPrefixes())) !== JSON.stringify(normalizedPrefixes(incomingPrefixes))) {
              throw new Error("The imported shared allow-list differs from an existing session's allow-list. Remove or disable exports on the existing sessions, then import again.");
            }

            const retainedNames = new Set(retainedSessions.map(getPeerProtocolName).filter(Boolean));
            currentSessions.filter((card) =>
              (!appendTranslations && replacingImports(card)) ||
              (!card.dataset.imported && isInitialPeerPlaceholder(card))
            ).forEach((card) => card.remove());

            $("routerId").value = parsed.routerId;
            $("logTarget").value = parsed.logTarget;
            $("deviceEnabled").checked = parsed.device.enabled;
            $("scanTime").value = parsed.device.scanTime;
            $("directEnabled").checked = parsed.direct.enabled;
            $("directInterface").value = parsed.direct.interface;
            $("directIpv4").checked = parsed.direct.ipv4;
            $("directIpv6").checked = parsed.direct.ipv6;
            $("bfdEnabled").checked = parsed.bfd.enabled || retainedSessions.some((card) =>
              card.dataset.sessionKind !== "custom" && card.querySelector('[data-field="bfd"]').checked
            );
            $("bfdInterface").value = parsed.bfd.interface;
            $("bfdMinRx").value = parsed.bfd.minRx;
            $("bfdMinTx").value = parsed.bfd.minTx;
            $("bfdIdleTx").value = parsed.bfd.idleTx;
            $("bfdMultiplier").value = parsed.bfd.multiplier;
            $("kernelEnabled").checked = parsed.kernel.enabled;
            $("kernelIpv4").checked = parsed.kernel.ipv4;
            $("kernelIpv6").checked = parsed.kernel.ipv6;
            $("kernelImport").value = parsed.kernel.import;
            $("kernelExport").value = parsed.kernel.export;
            $("staticEnabled").checked = parsed.static.enabled;
            $("staticIpv4").checked = parsed.static.ipv4;
            $("staticIpv6").checked = parsed.static.ipv6;
            $("staticRoutes").value = parsed.static.routes;
            $("bgpEnabled").checked = importedSessions.length > 0 || retainedSessions.length > 0;
            if (parsed.announcedPrefixesKnown) $("announcedPrefixes").value = parsed.announcedPrefixes.join("\n");
            const existingExtra = $("advancedStatements").value.trim();
            const importedExtra = parsed.extraStatements.trim();
            const extraParts = [...new Set([existingExtra, importedExtra].filter(Boolean))];
            if (extraParts.length > 1) warnings.add("Existing additional statements were retained alongside the imported config.");
            $("advancedStatements").value = extraParts.join("\n\n");
            $("configMode").value = "builder";
            syncProtocolCards();
            updateAnnouncementSummary();

            importedSessions.forEach((session) => {
              if (session.type === "custom") {
                const originalName = session.name;
                let candidate = originalName;
                let suffix = 2;
                while (retainedNames.has(candidate)) candidate = `${originalName}_${suffix++}`;
                let customConfig = session.config;
                if (candidate !== originalName) {
                  const headerPattern = new RegExp(`(\\bprotocol\\s+bgp\\s+)${originalName}(?=\\s*\\{)`, "i");
                  customConfig = customConfig.replace(headerPattern, (_match, prefix) => `${prefix}${candidate}`);
                  warnings.add(`${originalName} conflicted with an existing session and was renamed to ${candidate}.`);
                }
                retainedNames.add(candidate);
                addCustomPeer({ customConfig, imported: true, importedFrom: importFormat });
                return;
              }
              const peer = session.peer;
              const baseName = peer.name;
              let candidate = baseName;
              let suffix = 2;
              while (retainedNames.has(candidate)) candidate = `${baseName}_${suffix++}`;
              if (candidate !== baseName) warnings.add(`${baseName} conflicted with an existing session and was renamed to ${candidate}.`);
              retainedNames.add(candidate);
              addPeer({ ...peer, name: candidate, imported: true, importedFrom: importFormat });
            });
            syncProtocolCards();
            generate();
            const notes = [
              `Loaded ${importedSessions.length} BGP session${importedSessions.length === 1 ? "" : "s"} and guided protocol settings from the BIRD 3 config.`,
              appendTranslations
                ? "Existing sessions and their configuration were retained where compatible."
                : `Replaced ${previousImports.length} previous BIRD 3 builder import${previousImports.length === 1 ? "" : "s"}; manually entered sessions and imports from other formats were kept.`,
              ...warnings
            ];
            showTranslationResult(notes.join("\n"), warnings.size > 0);
            return;
          }
          if ($("sourceFormat").value === "bird2") {
            const existingNative = $("nativeConfig").value;
            const appending = $("appendTranslations").checked && Boolean(existingNative.trim());
            const combined = appending
              ? combineBird2Configs(existingNative, sourceText)
              : { config: sourceText.endsWith("\n") ? sourceText : `${sourceText}\n`, warnings: [] };
            const repaired = repairImportedBirdConfig(combined.config);
            $("nativeConfig").value = repaired.config;
            $("configMode").value = "native";
            syncConfigMode();
            generate();
            const notes = [
              appending
                ? `Added this BIRD 2 config to the existing native draft (${sourceText.split(/\r?\n/).length} source lines).`
                : `Loaded the complete BIRD 2 source into the native editor (${sourceText.split(/\r?\n/).length} lines).`,
              ...combined.warnings,
              ...repaired.repairs,
              ...repaired.warnings,
              "Review duplicate filters, tables, definitions, or includes, then validate the BIRD 2 to BIRD 3 result with the target BIRD 3 parser."
            ];
            showTranslationResult(notes.join("\n"), true);
            return;
          }
          const parsed = $("sourceFormat").value === "frr"
            ? parseFrrConfig(source)
            : parseBirdConfig(source);
          $("configMode").value = "builder";
          syncConfigMode();
          const warnings = new Set(parsed.warnings);
          const currentSessions = [...document.querySelectorAll("#bgpPeers .peer-session")];
          const importFormat = $("sourceFormat").value;
          const appendTranslations = $("appendTranslations").checked;
          const replacingImports = (card) => card.dataset.imported && card.dataset.importedFrom === importFormat;
          const previousImports = currentSessions.filter(replacingImports);
          const retainedSessions = currentSessions.filter((card) =>
            (appendTranslations || !replacingImports(card)) &&
            (card.dataset.imported || !isInitialPeerPlaceholder(card))
          );
          const hasRetainedImports = currentSessions.some((card) =>
            card.dataset.imported && (appendTranslations || !replacingImports(card))
          );
          const retainedNames = new Set(retainedSessions.map(getPeerProtocolName).filter(Boolean));
          currentSessions.filter((card) =>
            (!appendTranslations && replacingImports(card)) ||
            (!card.dataset.imported && isInitialPeerPlaceholder(card))
          ).forEach((card) => card.remove());
          if (parsed.routerId) {
            if (!isIpv4(parsed.routerId)) warnings.add(`Router ID "${parsed.routerId}" is not a valid IPv4 address and was not imported.`);
            else if (!hasRetainedImports) $("routerId").value = parsed.routerId;
            else if ($("routerId").value !== parsed.routerId) warnings.add(`Router ID "${parsed.routerId}" differs from the current builder value; the current value was kept.`);
          }
          $("bgpEnabled").checked = true;
          if (parsed.peers.some((peer) => peer.bfd)) $("bfdEnabled").checked = true;
          parsed.peers.forEach((peer, index) => {
            const baseName = peer.name;
            let candidate = baseName;
            let suffix = 2;
            while (retainedNames.has(candidate)) candidate = `${baseName}_${suffix++}`;
            if (candidate !== baseName) warnings.add(`${baseName} conflicted with an existing session and was renamed to ${candidate}.`);
            retainedNames.add(candidate);
            addPeer({ ...peer, name: candidate, importedFrom: importFormat });
          });
          syncProtocolCards();
          generate();
          const notes = [
            `Added ${parsed.peers.length} BGP session${parsed.peers.length === 1 ? "" : "s"} to the builder.`,
            appendTranslations
              ? `Previous ${importFormat} imports and manually entered sessions were kept.`
              : `Replaced ${previousImports.length} previous ${importFormat} session${previousImports.length === 1 ? "" : "s"}; imports from other formats and manually entered sessions were kept.`,
            ...warnings
          ];
          showTranslationResult(notes.join("\n"), warnings.size > 0);
        } catch (error) {
          showTranslationResult(error instanceof Error ? error.message : "Could not translate this configuration.", true);
        }
      }

      function clearSource() {
        $("sourceConfig").value = "";
        $("sourceFile").value = "";
        showTranslationResult("");
      }

      async function loadSourceFile() {
        const file = $("sourceFile").files[0];
        if (!file) return;
        try {
          const source = await file.text();
          $("sourceConfig").value = source;
          const lineCount = source ? source.split(/\r?\n/).length : 0;
          showTranslationResult(`Loaded "${file.name}" (${lineCount} lines). Confirm the source format, then choose Import / repair config.`);
        } catch (error) {
          const detail = error instanceof Error ? `: ${error.message}` : "";
          showTranslationResult(`Could not read "${file.name}"${detail}`, true);
        }
      }

      function applyFailoverPreferences() {
        const upstreams = [...document.querySelectorAll("#bgpPeers .peer-session")]
          .filter((card) => card.dataset.sessionKind !== "custom" &&
            card.querySelector('[data-field="role"]').value === "upstream");
        const primary = upstreams.find((card) => card.dataset.peerId === $("preferredUpstream").value);
        const primaryValue = Number($("primaryPreference").value);
        const backupValue = Number($("backupPreference").value);
        if (!primary || upstreams.length < 2) {
          $("multihomingResult").textContent = "Add at least two sessions and set their type to Upstream first.";
          return;
        }
        if (!Number.isInteger(primaryValue) || primaryValue < 0 || primaryValue > 4294967295 ||
            !Number.isInteger(backupValue) || backupValue < 0 || backupValue > 4294967295 ||
            primaryValue <= backupValue) {
          $("multihomingResult").textContent = "Use valid 32-bit values and make the primary preference higher than the backup.";
          return;
        }
        const withoutImport = upstreams.find((card) => card.querySelector('[data-field="import"]').value !== "all");
        if (withoutImport) {
          $("multihomingResult").textContent = `${withoutImport.querySelector('[data-field="name"]').value || "An upstream"} must import routes for local preference to be applied. Set its import policy to All first.`;
          return;
        }
        upstreams.forEach((card) => {
          card.querySelector('[data-field="localPref"]').value = card === primary ? String(primaryValue) : String(backupValue);
        });
        $("multihomingResult").textContent = `Applied ${primaryValue} to ${primary.querySelector('[data-field="name"]').value} and ${backupValue} to ${upstreams.length - 1} backup upstream${upstreams.length === 2 ? "" : "s"}.`;
        generate();
      }

      function loadBgpExample() {
        const sessions = [...document.querySelectorAll("#bgpPeers .peer-session")];
        const first = sessions[0];
        if (sessions.length === 1 && first && isInitialPeerPlaceholder(first)) first.remove();
        const existingNames = new Set(
          sessions.map(getPeerProtocolName).filter(Boolean)
        );
        let name = "example_peer";
        let suffix = 2;
        while (existingNames.has(name)) name = `example_peer_${suffix++}`;
        $("configMode").value = "builder";
        syncConfigMode();
        $("bgpEnabled").checked = true;
        addPeer({
          role: "upstream",
          name,
          localAs: "64512",
          address: "198.51.100.1",
          neighborAs: "64496",
          ipv4: true,
          ipv6: false,
          import: "all",
          export: "none"
        });
      }

      function loadStaticExample() {
        $("configMode").value = "builder";
        syncConfigMode();
        $("staticRoutes").value = "203.0.113.0/24 via 192.0.2.254\n2001:db8:1::/48 blackhole";
        $("staticEnabled").checked = true;
        syncProtocolCards();
        generate();
      }

      controls.forEach((control) => control.addEventListener("input", () => {
        syncProtocolCards();
        generate();
      }));
      controls.forEach((control) => control.addEventListener("change", syncProtocolCards));
      $("copyButton").addEventListener("click", copyConfig);
      $("downloadButton").addEventListener("click", downloadConfig);
      $("loadBgpExample").addEventListener("click", loadBgpExample);
      $("loadStaticExample").addEventListener("click", loadStaticExample);
      $("addPeerButton").addEventListener("click", () => addPeer());
      $("addCustomPeerButton").addEventListener("click", () => addCustomPeer());
      $("translateButton").addEventListener("click", translateConfig);
      $("clearSourceButton").addEventListener("click", clearSource);
      $("sourceFile").addEventListener("change", loadSourceFile);
      $("sourceFormat").addEventListener("change", syncSourcePlaceholder);
      $("applyFailover").addEventListener("click", applyFailoverPreferences);
      $("announcedPrefixes").addEventListener("input", updateAnnouncementSummary);
      addPeer();
      syncProtocolCards();
      syncSourcePlaceholder();
      updateAnnouncementSummary();
      generate();
    })();
