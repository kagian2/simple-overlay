//! A tiny local web server for OBS/Streamlabs browser sources. It serves a page with only the
//! "stream" widgets, so viewers see them and the player doesn't.

use crate::sensors::Shared;
use std::sync::Arc;
use tauri::AppHandle;
use tiny_http::{Header, Response, Server};

pub struct ObsServer {
    pub port: u16,
    server: Arc<Server>,
}

impl Drop for ObsServer {
    fn drop(&mut self) {
        self.server.unblock();
    }
}

fn header(k: &str, v: &str) -> Header {
    Header::from_bytes(k.as_bytes(), v.as_bytes()).expect("header")
}

pub fn start(app: AppHandle, shared: Arc<Shared>, port: u16) -> Result<ObsServer, String> {
    let server = Arc::new(
        Server::http(("127.0.0.1", port)).map_err(|e| format!("Port {port} is busy: {e}"))?,
    );
    let s2 = server.clone();
    std::thread::Builder::new()
        .name("obs-server".into())
        .spawn(move || {
            for req in s2.incoming_requests() {
                let url = req.url().split('?').next().unwrap_or("/").to_string();
                if url == "/api/state" {
                    let config = shared.config_json.lock().unwrap().clone();
                    let snap = shared.snapshot_json.lock().unwrap().clone();
                    let catalog =
                        serde_json::to_string(&*shared.catalog.lock().unwrap()).unwrap_or("null".into());
                    let body = format!(
                        r#"{{"config":{},"snap":{},"catalog":{}}}"#,
                        if config.is_empty() { "null" } else { &config },
                        if snap.is_empty() { "null" } else { &snap },
                        catalog
                    );
                    let _ = req.respond(
                        Response::from_string(body)
                            .with_header(header("Content-Type", "application/json"))
                            .with_header(header("Cache-Control", "no-store"))
                            .with_header(header("Access-Control-Allow-Origin", "*")),
                    );
                    continue;
                }
                let path = if url == "/" || url == "/obs" { "/obs.html".to_string() } else { url };
                match app.asset_resolver().get(path.clone()) {
                    Some(a) => {
                        let _ = req.respond(
                            Response::from_data(a.bytes).with_header(header("Content-Type", &a.mime_type)),
                        );
                    }
                    None => {
                        // Dev builds serve the frontend from Vite: send the browser there,
                        // and tell the page where the data lives.
                        if let Some(dev) = app.config().build.dev_url.clone() {
                            let loc = format!("{}{}?api=http://127.0.0.1:{port}", dev.as_str().trim_end_matches('/'), path);
                            let _ = req.respond(Response::empty(302).with_header(header("Location", &loc)));
                        } else {
                            let _ = req.respond(Response::from_string("Not found").with_status_code(404));
                        }
                    }
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(ObsServer { port, server })
}
