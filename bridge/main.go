// Gearforge DPS bridge: a tiny local companion for gearforge.dannyseabra.design/dps.
//
// Web pages cannot read Soulbound's combat logs (browsers block the AppData
// tree), so this program does the reading and serves the same /api/combat-log
// contract as Gearforge's dev server, on 127.0.0.1 only. The website detects
// it and uses it automatically. Read-only; nothing is uploaded by this program.
package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const port = "27423"
const site = "https://gearforge.dannyseabra.design/dps"

func logsDir() string {
	if d := os.Getenv("SBW_COMBAT_LOGS"); d != "" {
		return d
	}
	return filepath.Join(os.Getenv("LOCALAPPDATA"), "worldwidewebb", "combat_logs")
}

type fileInfo struct {
	Name  string `json:"name"`
	Mtime int64  `json:"mtime"`
	Size  int64  `json:"size"`
}

func listLogs() ([]fileInfo, error) {
	entries, err := os.ReadDir(logsDir())
	if err != nil {
		return nil, err
	}
	var out []fileInfo
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".log") {
			continue
		}
		if fi, err := e.Info(); err == nil {
			out = append(out, fileInfo{e.Name(), fi.ModTime().UnixMilli(), fi.Size()})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Mtime > out[j].Mtime }) // newest first
	return out, nil
}

// CORS: only the Gearforge site and local dev may talk to this bridge, and
// Chrome's Private Network Access preflight must be answered.
func cors(w http.ResponseWriter, r *http.Request) bool {
	origin := r.Header.Get("Origin")
	switch origin {
	case "https://gearforge.dannyseabra.design", "http://localhost:8123", "http://127.0.0.1:8123", "":
	default:
		http.Error(w, "forbidden origin", http.StatusForbidden)
		return false
	}
	if origin != "" {
		w.Header().Set("Access-Control-Allow-Origin", origin)
	}
	w.Header().Set("Access-Control-Allow-Private-Network", "true")
	w.Header().Set("Access-Control-Allow-Methods", "GET, OPTIONS")
	if r.Method == http.MethodOptions {
		w.WriteHeader(http.StatusNoContent)
		return false
	}
	return true
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	json.NewEncoder(w).Encode(v)
}

func combatLog(w http.ResponseWriter, r *http.Request) {
	if !cors(w, r) {
		return
	}
	q := r.URL.Query()
	files, err := listLogs()
	if err != nil || len(files) == 0 {
		if q.Get("list") != "" {
			writeJSON(w, map[string]any{"ok": true, "files": []fileInfo{}})
			return
		}
		writeJSON(w, map[string]any{"ok": true, "file": nil, "offset": 0, "lines": ""})
		return
	}
	if q.Get("list") != "" {
		writeJSON(w, map[string]any{"ok": true, "files": files})
		return
	}
	// newest, or an explicitly picked file (must be one the listing returned)
	target := files[0]
	if pick := q.Get("pick"); pick != "" {
		for _, f := range files {
			if f.Name == pick {
				target = f
				break
			}
		}
	}
	offset := int64(0)
	if q.Get("file") == target.Name {
		if v, err := strconv.ParseInt(q.Get("offset"), 10, 64); err == nil && v > 0 {
			offset = v
		}
	}
	f, err := os.Open(filepath.Join(logsDir(), target.Name))
	if err != nil {
		writeJSON(w, map[string]any{"ok": false, "file": target.Name, "offset": offset, "lines": "", "error": err.Error()})
		return
	}
	defer f.Close()
	if offset > 0 {
		if _, err := f.Seek(offset, 0); err != nil {
			offset = 0
		}
	}
	// read from the seek position to EOF
	data := make([]byte, 0, 1<<16)
	tmp := make([]byte, 1<<16)
	for {
		n, e := f.Read(tmp)
		if n > 0 {
			data = append(data, tmp[:n]...)
		}
		if e != nil {
			break
		}
	}
	cut := -1
	for i := len(data) - 1; i >= 0; i-- { // complete lines only
		if data[i] == '\n' {
			cut = i
			break
		}
	}
	done := []byte{}
	if cut >= 0 {
		done = data[:cut+1]
	}
	writeJSON(w, map[string]any{"ok": true, "file": target.Name,
		"offset": offset + int64(len(done)), "lines": string(done)})
}

func main() {
	fmt.Println("Gearforge DPS bridge")
	fmt.Println("  reading:", logsDir())
	fmt.Println("  serving: http://127.0.0.1:" + port + "  (this computer only)")
	fmt.Println("  leave this window open while you play; close it to stop")
	http.HandleFunc("/api/combat-log", combatLog)
	// let the site (or a human) confirm the bridge is alive
	http.HandleFunc("/api/ping", func(w http.ResponseWriter, r *http.Request) {
		if cors(w, r) {
			writeJSON(w, map[string]any{"ok": true, "bridge": "gearforge-dps", "v": 1})
		}
	})
	go exec.Command("rundll32", "url.dll,FileProtocolHandler", site).Start()
	if err := http.ListenAndServe("127.0.0.1:"+port, nil); err != nil {
		fmt.Println("could not start (already running?):", err)
		fmt.Scanln()
	}
}
