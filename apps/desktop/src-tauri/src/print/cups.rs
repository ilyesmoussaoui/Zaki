//! Mac and Linux: both print through CUPS, which reads PDF by itself.

use super::Printer;
use crate::error::{Error, Result};
use std::{
    io::Write,
    process::{Command, Stdio},
};

pub fn printers() -> Result<Vec<Printer>> {
    let list = said(Command::new("lpstat").arg("-e"))?;
    let default = said(Command::new("lpstat").arg("-d")).unwrap_or_default();
    // The sentence is translated on a French Mac. The name after the colon is not.
    let default = default.split_once(':').map(|(_, name)| name.trim().to_owned());
    Ok(list
        .lines()
        .map(str::trim)
        .filter(|name| !name.is_empty())
        .map(|name| Printer { name: name.into(), is_default: default.as_deref() == Some(name) })
        .collect())
}

pub fn send_raw(printer: &str, bytes: &[u8]) -> Result<()> {
    print(Command::new("lp").args(["-d", printer, "-o", "raw"]), bytes)
}

pub fn print_pdf(printer: Option<&str>, pdf: &[u8], copies: u16) -> Result<()> {
    let mut command = Command::new("lp");
    if let Some(name) = printer {
        command.args(["-d", name]);
    }
    command.args(["-n", &copies.to_string()]);
    print(&mut command, pdf)
}

fn failed(error: impl ToString) -> Error {
    Error::Printer(error.to_string())
}

fn said(command: &mut Command) -> Result<String> {
    let done = command.output().map_err(failed)?;
    Ok(String::from_utf8_lossy(&done.stdout).into_owned())
}

fn print(command: &mut Command, bytes: &[u8]) -> Result<()> {
    let mut running = command
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(failed)?;
    // A printer that does not exist ends the command before it has read everything.
    let written = running.stdin.take().map_or(Ok(()), |mut input| input.write_all(bytes));
    let done = running.wait_with_output().map_err(failed)?;
    if !done.status.success() {
        return Err(Error::Printer(String::from_utf8_lossy(&done.stderr).trim().to_owned()));
    }
    written.map_err(failed)
}
