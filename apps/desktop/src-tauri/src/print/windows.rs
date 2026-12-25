//! Windows: the spooler for tickets, and the system's own PDF reader for pages.
#![allow(unsafe_code)]

use super::Printer;
use crate::error::{Error, Result};
use std::ffi::c_void;
use windows::{
    Data::Pdf::{PdfDocument, PdfPageRenderOptions},
    Graphics::Imaging::{
        BitmapAlphaMode, BitmapDecoder, BitmapPixelFormat, BitmapTransform, ColorManagementMode,
        ExifOrientationMode,
    },
    Storage::Streams::{DataWriter, InMemoryRandomAccessStream},
    UI::Color,
    Win32::{
        Graphics::{
            Gdi::{
                BI_RGB, BITMAPINFO, BITMAPINFOHEADER, CreateDCW, DEVMODEW, DIB_RGB_COLORS,
                DM_COPIES, DM_ORIENTATION, DM_OUT_BUFFER, DeleteDC, GetDeviceCaps, HDC, LOGPIXELSX,
                LOGPIXELSY, PHYSICALHEIGHT, PHYSICALOFFSETX, PHYSICALOFFSETY, PHYSICALWIDTH,
                SRCCOPY, StretchDIBits,
            },
            Printing::{
                ClosePrinter, DOC_INFO_1W, DocumentPropertiesW, EndDocPrinter, EndPagePrinter,
                EnumPrintersW, GetDefaultPrinterW, OpenPrinterW, PRINTER_ENUM_CONNECTIONS,
                PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_4W, StartDocPrinterW,
                StartPagePrinter, WritePrinter,
            },
        },
        Storage::Xps::{AbortDoc, DOCINFOW, EndDoc, EndPage, StartDocW, StartPage},
        System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize},
    },
    core::{HSTRING, PCWSTR, PWSTR},
};

const NAME: &str = "Zaki";
/// Sharp for text and barcodes. More only makes the spooler slow.
const MAX_DPI: i32 = 300;

fn failed(error: windows::core::Error) -> Error {
    Error::Printer(error.message())
}
fn last_error() -> Error {
    failed(windows::core::Error::from_win32())
}

pub fn printers() -> Result<Vec<Printer>> {
    let default = default_printer();
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    let (mut needed, mut count) = (0, 0);
    // SAFETY: the first call only asks for the size; the second writes into a buffer of that
    // size, aligned for the structures it holds, which lives until the names are copied.
    unsafe {
        let _ = EnumPrintersW(flags, None, 4, None, &mut needed, &mut count);
        if needed == 0 {
            return Ok(Vec::new());
        }
        let mut buffer = vec![0_u64; (needed as usize).div_ceil(8)];
        let bytes =
            std::slice::from_raw_parts_mut(buffer.as_mut_ptr().cast::<u8>(), needed as usize);
        EnumPrintersW(flags, None, 4, Some(bytes), &mut needed, &mut count).map_err(failed)?;
        let found =
            std::slice::from_raw_parts(buffer.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize);
        Ok(found
            .iter()
            .filter_map(|info| info.pPrinterName.to_string().ok())
            .map(|name| Printer { is_default: Some(&name) == default.as_ref(), name })
            .collect())
    }
}

fn default_printer() -> Option<String> {
    let mut size = 0;
    // SAFETY: as above, the size is asked first and the buffer has it.
    unsafe {
        let _ = GetDefaultPrinterW(None, &mut size);
        let mut name = vec![0_u16; size as usize];
        GetDefaultPrinterW(Some(PWSTR(name.as_mut_ptr())), &mut size).ok().ok()?;
        String::from_utf16(name.split(|unit| *unit == 0).next()?).ok()
    }
}

struct OpenPrinter(PRINTER_HANDLE);
impl OpenPrinter {
    fn named(name: &str) -> Result<Self> {
        let mut handle = PRINTER_HANDLE::default();
        // SAFETY: the name outlives the call.
        unsafe { OpenPrinterW(&HSTRING::from(name), &mut handle, None).map_err(failed)? };
        Ok(Self(handle))
    }
}
impl Drop for OpenPrinter {
    fn drop(&mut self) {
        // SAFETY: opened in `named`, closed once.
        let _ = unsafe { ClosePrinter(self.0) };
    }
}

pub fn send_raw(printer: &str, bytes: &[u8]) -> Result<()> {
    let printer = OpenPrinter::named(printer)?;
    let (mut name, mut kind) = (wide(NAME), wide("RAW"));
    let about = DOC_INFO_1W {
        pDocName: PWSTR(name.as_mut_ptr()),
        pOutputFile: PWSTR::null(),
        pDatatype: PWSTR(kind.as_mut_ptr()),
    };
    // SAFETY: the strings and the bytes outlive the calls, and the handle is open.
    unsafe {
        if StartDocPrinterW(printer.0, 1, &about) == 0 {
            return Err(last_error());
        }
        let sent = (|| {
            StartPagePrinter(printer.0).ok().map_err(failed)?;
            let mut rest = bytes;
            while !rest.is_empty() {
                let size = u32::try_from(rest.len()).unwrap_or(u32::MAX);
                let mut written = 0;
                WritePrinter(printer.0, rest.as_ptr().cast::<c_void>(), size, &mut written)
                    .ok()
                    .map_err(failed)?;
                if written == 0 {
                    return Err(Error::Printer("the printer takes nothing".into()));
                }
                rest = &rest[written as usize..];
            }
            EndPagePrinter(printer.0).ok().map_err(failed)
        })();
        let ended = EndDocPrinter(printer.0).ok().map_err(failed);
        sent.and(ended)
    }
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/// A page as pixels, top row first, four bytes each.
struct Picture {
    /// Its real size, in 96ths of an inch.
    size: (f32, f32),
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

pub fn print_pdf(printer: Option<&str>, pdf: &[u8], copies: u16) -> Result<()> {
    let name =
        printer.map(str::to_owned).or_else(default_printer).ok_or(Error::PrinterNotChosen)?;
    // SAFETY: may be called on a thread that is initialised already, which changes nothing.
    let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
    let document = open_pdf(pdf).map_err(failed)?;
    let paper = Paper::of(&name, copies)?;
    paper.start()?;
    for index in 0..document.PageCount().map_err(failed)? {
        let done =
            draw(&document, index, &paper).map_err(failed).and_then(|picture| paper.page(&picture));
        if done.is_err() {
            paper.abort();
            return done;
        }
    }
    paper.end()
}

fn open_pdf(pdf: &[u8]) -> windows::core::Result<PdfDocument> {
    let stream = InMemoryRandomAccessStream::new()?;
    let writer = DataWriter::CreateDataWriter(&stream)?;
    writer.WriteBytes(pdf)?;
    writer.StoreAsync()?.get()?;
    writer.FlushAsync()?.get()?;
    writer.DetachStream()?;
    stream.Seek(0)?;
    PdfDocument::LoadFromStreamAsync(&stream)?.get()
}

fn draw(document: &PdfDocument, index: u32, paper: &Paper) -> windows::core::Result<Picture> {
    let page = document.GetPage(index)?;
    let options = PdfPageRenderOptions::new()?;
    let size = page.Size()?;
    options.SetDestinationWidth(paper.pixels_for(size.Width))?;
    options.SetBackgroundColor(Color { A: 255, R: 255, G: 255, B: 255 })?;
    let stream = InMemoryRandomAccessStream::new()?;
    page.RenderWithOptionsToStreamAsync(&stream, &options)?.get()?;
    let decoder = BitmapDecoder::CreateAsync(&stream)?.get()?;
    let pixels = decoder
        .GetPixelDataTransformedAsync(
            BitmapPixelFormat::Bgra8,
            BitmapAlphaMode::Ignore,
            &BitmapTransform::new()?,
            ExifOrientationMode::IgnoreExifOrientation,
            ColorManagementMode::DoNotColorManage,
        )?
        .get()?
        .DetachPixelData()?;
    Ok(Picture {
        size: (size.Width, size.Height),
        width: decoder.PixelWidth()?,
        height: decoder.PixelHeight()?,
        pixels: pixels.to_vec(),
    })
}

/// The printer's sheet, with the copies asked for.
struct Paper {
    context: HDC,
}

impl Paper {
    fn of(printer: &str, copies: u16) -> Result<Self> {
        let open = OpenPrinter::named(printer)?;
        let name = HSTRING::from(printer);
        // SAFETY: the driver says how much it writes, and the buffer has that size, aligned.
        unsafe {
            let size = DocumentPropertiesW(None, open.0, &name, None, None, 0);
            let size = usize::try_from(size).map_err(|_| last_error())?;
            let mut buffer = vec![0_u64; size.div_ceil(8)];
            let mode = buffer.as_mut_ptr().cast::<DEVMODEW>();
            if DocumentPropertiesW(None, open.0, &name, Some(mode), None, DM_OUT_BUFFER.0) < 0 {
                return Err(last_error());
            }
            (*mode).dmFields |= DM_COPIES | DM_ORIENTATION;
            (*mode).Anonymous1.Anonymous1.dmCopies = i16::try_from(copies).unwrap_or(1);
            (*mode).Anonymous1.Anonymous1.dmOrientation = 1;
            let context = CreateDCW(PCWSTR::null(), &name, PCWSTR::null(), Some(mode));
            if context.is_invalid() {
                return Err(last_error());
            }
            Ok(Self { context })
        }
    }

    fn measure(&self, what: windows::Win32::Graphics::Gdi::GET_DEVICE_CAPS_INDEX) -> i32 {
        // SAFETY: the context is open as long as `self`.
        unsafe { GetDeviceCaps(Some(self.context), what) }
    }

    /// Enough pixels for a page of that width, in 96ths of an inch.
    fn pixels_for(&self, width: f32) -> u32 {
        let dpi = self.measure(LOGPIXELSX).clamp(1, MAX_DPI);
        (width / 96.0 * dpi as f32).round().max(1.0) as u32
    }

    fn start(&self) -> Result<()> {
        let name = HSTRING::from(NAME);
        let about = DOCINFOW {
            cbSize: i32::try_from(size_of::<DOCINFOW>()).unwrap_or(0),
            lpszDocName: PCWSTR(name.as_ptr()),
            ..Default::default()
        };
        // SAFETY: the name outlives the call.
        self.worked(unsafe { StartDocW(self.context, &about) })
    }

    /// At its real size, from the corner of the sheet and not of the printable area, so margins
    /// stay as designed. Only a page larger than the sheet is made smaller.
    fn page(&self, picture: &Picture) -> Result<()> {
        let dots = |size: f32, dpi| size / 96.0 * self.measure(dpi) as f32;
        let (width, height) = (dots(picture.size.0, LOGPIXELSX), dots(picture.size.1, LOGPIXELSY));
        let fits = (self.measure(PHYSICALWIDTH) as f32 / width)
            .min(self.measure(PHYSICALHEIGHT) as f32 / height)
            .min(1.0);
        let format = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: u32::try_from(size_of::<BITMAPINFOHEADER>()).unwrap_or(0),
                biWidth: i32::try_from(picture.width).unwrap_or(0),
                // Negative: the first row is the top one.
                biHeight: -i32::try_from(picture.height).unwrap_or(0),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: `pixels` holds width x height x 4 bytes, as the format says.
        unsafe {
            self.worked(StartPage(self.context))?;
            let rows = StretchDIBits(
                self.context,
                -self.measure(PHYSICALOFFSETX),
                -self.measure(PHYSICALOFFSETY),
                (width * fits).round() as i32,
                (height * fits).round() as i32,
                0,
                0,
                format.bmiHeader.biWidth,
                -format.bmiHeader.biHeight,
                Some(picture.pixels.as_ptr().cast::<c_void>()),
                &format,
                DIB_RGB_COLORS,
                SRCCOPY,
            );
            self.worked(rows)?;
            self.worked(EndPage(self.context))
        }
    }

    fn end(&self) -> Result<()> {
        // SAFETY: a document was started.
        self.worked(unsafe { EndDoc(self.context) })
    }
    fn abort(&self) {
        // SAFETY: a document was started.
        unsafe { AbortDoc(self.context) };
    }
    fn worked(&self, answer: i32) -> Result<()> {
        if answer > 0 { Ok(()) } else { Err(last_error()) }
    }
}
impl Drop for Paper {
    fn drop(&mut self) {
        // SAFETY: created in `of`, deleted once.
        let _ = unsafe { DeleteDC(self.context) };
    }
}
