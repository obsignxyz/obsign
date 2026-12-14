// Headless Chrome for screenshots, stills and checks (playwright-core + the installed Chrome).
import { chromium } from "playwright-core";
export const CHROME = process.env.CHROME_PATH || "C:/Program Files/Google/Chrome/Application/chrome.exe";
export const launch = () => chromium.launch({ executablePath: CHROME, args: process.env.SOFTWARE_GL ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] : ["--use-angle=d3d11", "--enable-gpu", "--ignore-gpu-blocklist"] });
export const BASE = process.env.BASE || "http://127.0.0.1:5490";
