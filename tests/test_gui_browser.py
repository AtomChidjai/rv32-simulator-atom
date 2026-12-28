"""Real-browser smoke coverage for the FastAPI + Next.js workflow."""

import os
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path
from urllib.request import urlopen

import pytest

selenium = pytest.importorskip("selenium")

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.support.ui import Select, WebDriverWait


pytestmark = [
    pytest.mark.browser,
    pytest.mark.skipif(
        os.environ.get("RUN_BROWSER_TESTS") != "1",
        reason="set RUN_BROWSER_TESTS=1 to run the real-browser smoke test",
    ),
]

PROJECT_ROOT = Path(__file__).parents[1]


def find_free_port() -> int:
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def create_browser() -> webdriver.Remote:
    chrome = (
        shutil.which("google-chrome")
        or shutil.which("chromium")
        or shutil.which("chromium-browser")
    )
    if chrome:
        options = webdriver.ChromeOptions()
        options.binary_location = chrome
        options.add_argument("--headless=new")
        options.add_argument("--no-sandbox")
        options.add_argument("--disable-dev-shm-usage")
        options.add_argument("--window-size=1600,1000")
        options.set_capability("goog:loggingPrefs", {"browser": "ALL"})
        return webdriver.Chrome(options=options)

    firefox = shutil.which("firefox")
    if firefox:
        options = webdriver.FirefoxOptions()
        options.binary_location = firefox
        options.add_argument("-headless")
        return webdriver.Firefox(options=options)

    pytest.skip("Chrome/Chromium or Firefox is required for browser smoke tests")


def wait_for_server(url: str, process: subprocess.Popen[str]) -> None:
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if process.poll() is not None:
            stdout, stderr = process.communicate()
            raise AssertionError(
                f"GUI server exited early\nstdout:\n{stdout}\nstderr:\n{stderr}"
            )
        try:
            with urlopen(url, timeout=1) as response:
                if response.status == 200:
                    return
        except OSError:
            time.sleep(0.1)
    raise AssertionError("GUI server did not become ready within 20 seconds")


def test_primary_gui_workflow_in_real_browser() -> None:
    port = find_free_port()
    url = f"http://127.0.0.1:{port}"
    env = os.environ.copy()
    env.pop("PYTEST_CURRENT_TEST", None)
    env["RV32I_GUI_HOST"] = "127.0.0.1"
    env["RV32I_GUI_PORT"] = str(port)
    process = subprocess.Popen(
        [sys.executable, "gui/app.py"],
        cwd=PROJECT_ROOT,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )
    driver = None
    try:
        wait_for_server(url, process)
        driver = create_browser()
        driver.set_window_size(1600, 1000)
        driver.get(url)
        wait = WebDriverWait(driver, 20)

        def find(testid: str):
            return driver.find_element(By.CSS_SELECTOR, f'[data-testid="{testid}"]')

        def click(testid: str) -> None:
            wait.until(lambda browser: find(testid).is_enabled())
            find(testid).click()

        def has_text(testid: str, text: str):
            return lambda browser: text in find(testid).text

        wait.until(has_text("sim-status", "Compiled"))

        Select(find("sim-example")).select_by_value("hello-terminal")
        wait.until(has_text("sim-status", "Compiled"))
        click("sim-run")
        wait.until(has_text("sim-status", "Halted"))

        click("sim-terminal")
        wait.until(has_text("terminal-output", "Hello from RISC-V!"))
        click("close-drawer")

        click("sim-compile")
        wait.until(has_text("sim-status", "Compiled"))

        click("sim-step")
        wait.until(lambda browser: find("sim-step-back").is_enabled())
        click("sim-step-back")
        click("sim-reset")
        wait.until(has_text("sim-status", "Reset"))

        click("mode-multi")
        wait.until(has_text("sim-status", "Multi-Cycle"))
        click("sim-step")
        wait.until(lambda browser: find("mc-track"))

        click("sim-reset")
        click("mode-pipe")
        wait.until(lambda browser: find("datapath-diagram"))
        wait.until(lambda browser: find("pipeline-gantt"))
        Select(find("pipeline-predictor")).select_by_value("2bit")
        click("sim-step")

        click("sim-reset")
        click("mode-single")
        wait.until(has_text("sim-status", "Single-Cycle"))
        first_line = wait.until(
            lambda browser: browser.find_element(
                By.CSS_SELECTOR, '[data-testid="asm-line"]'
            )
        )
        first_line.click()
        wait.until(lambda browser: first_line.get_attribute("aria-pressed") == "true")
        click("sim-run")
        wait.until(has_text("sim-status", "Breakpoint"))

        if isinstance(driver, webdriver.Chrome):
            severe = [
                entry
                for entry in driver.get_log("browser")
                if entry.get("level") in {"SEVERE", "ERROR"}
            ]
            assert severe == []
    finally:
        if driver is not None:
            driver.quit()
        process.terminate()
        try:
            process.communicate(timeout=10)
        except subprocess.TimeoutExpired:
            process.kill()
            process.communicate()
