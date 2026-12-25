//! Where a scanner puts the code inside its reports. The standard ("HID Point of Sale Usage
//! Tables") names the parts, and each maker places them as it likes, so the scanner's own
//! description is read instead of a list of models.

const SCANNER_PAGE: u32 = 0x8c;
const DECODED_DATA: u32 = 0x8c_00fe;
const DATA_CONTINUES: u32 = 0x8c_00ff;
const BYTE_COUNT: u32 = 0x01_003b;

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Layout {
    pub report_id: u8,
    /// All positions are in bytes, after the report number.
    data: (usize, usize),
    count: Option<usize>,
    /// Byte and bit that say "the code goes on in the next report".
    continues: Option<(usize, u8)>,
}

impl Layout {
    /// The bytes of the code in this report, and whether more follow.
    pub fn read<'a>(&self, report: &'a [u8]) -> Option<(&'a [u8], bool)> {
        let body = if self.report_id == 0 {
            report
        } else {
            report.split_first().filter(|(id, _)| **id == self.report_id)?.1
        };
        let (start, size) = self.data;
        let data = body.get(start..)?;
        let mut data = &data[..size.min(data.len())];
        if let Some(count) = self.count {
            data = &data[..usize::from(*body.get(count)?).min(data.len())];
        } else {
            let end = data.iter().rposition(|byte| *byte != 0).map_or(0, |last| last + 1);
            data = &data[..end];
        }
        let more =
            self.continues.is_some_and(|(at, bit)| body.get(at).is_some_and(|b| b >> bit & 1 == 1));
        Some((data, more))
    }
}

#[derive(Clone, Copy, Default)]
struct Global {
    page: u32,
    size: usize,
    count: usize,
    report: u8,
}

/// The first report that carries a decoded code, if this device has one.
pub fn layout(descriptor: &[u8]) -> Option<Layout> {
    let mut global = Global::default();
    let mut saved = Vec::new();
    let mut usages: Vec<u32> = Vec::new();
    let mut first_usage = 0;
    let mut found: Vec<Layout> = Vec::new();
    // Bits used so far, per report number.
    let mut bits = [0_usize; 256];

    let mut rest = descriptor;
    while let Some((&prefix, tail)) = rest.split_first() {
        if prefix == 0xfe {
            // A long item. None is defined, so it is only stepped over.
            rest = tail.get(usize::from(*tail.first()?) + 2..)?;
            continue;
        }
        let size = [0, 1, 2, 4][usize::from(prefix & 3)];
        let bytes = tail.get(..size)?;
        rest = &tail[size..];
        let value = bytes.iter().rev().fold(0_u32, |all, byte| all << 8 | u32::from(*byte));
        let usage = |page: u32| if size == 4 { value } else { page << 16 | value };
        match prefix & 0xfc {
            0x04 => global.page = value,
            0x74 => global.size = value as usize,
            0x94 => global.count = value as usize,
            0x84 => global.report = u8::try_from(value).ok()?,
            0xa4 => saved.push(global),
            0xb4 => global = saved.pop()?,
            0x08 => usages.push(usage(global.page)),
            0x18 => first_usage = usage(global.page),
            0x28 => usages.extend((first_usage..=usage(global.page)).take(256)),
            // Input
            0x80 => {
                let start = bits[usize::from(global.report)];
                bits[usize::from(global.report)] += global.size.checked_mul(global.count)?;
                if global.count > 0 {
                    place(&mut found, global, start, &usages);
                }
                usages.clear();
            }
            // Output, feature, and the opening and closing of a collection.
            0x90 | 0xb0 | 0xa0 | 0xc0 => usages.clear(),
            _ => {}
        }
    }
    found.into_iter().find(|layout| layout.data.1 > 0)
}

fn place(found: &mut Vec<Layout>, global: Global, start: usize, usages: &[u32]) {
    let at = found.iter().position(|l| l.report_id == global.report).unwrap_or_else(|| {
        found.push(Layout { report_id: global.report, ..Layout::default() });
        found.len() - 1
    });
    let layout = &mut found[at];
    for (index, usage) in usages.iter().enumerate() {
        let bit = start + index.min(global.count - 1) * global.size;
        match *usage {
            // One usage for the whole row of bytes, or the first of them.
            DECODED_DATA if layout.data.1 == 0 && global.size == 8 => {
                layout.data = (bit / 8, global.count - index.min(global.count - 1));
            }
            BYTE_COUNT => layout.count = Some(bit / 8),
            DATA_CONTINUES => layout.continues = Some((bit / 8, (bit % 8) as u8)),
            _ => {}
        }
    }
}

pub fn is_scanner(usage_page: u16) -> bool {
    u32::from(usage_page) == SCANNER_PAGE
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Report 2: length, three symbology bytes, 56 bytes of code, then a flag in the last byte.
    const TYPICAL: &[u8] = &[
        0x05, 0x8c, 0x09, 0x02, 0xa1, 0x01, // scanner, application
        0x09, 0x12, 0xa1, 0x02, 0x85, 0x02, 0x15, 0x00, 0x26, 0xff, 0x00, 0x75,
        0x08, // scanned data
        0x95, 0x01, 0x05, 0x01, 0x09, 0x3b, 0x81, 0x02, // byte count
        0x95, 0x03, 0x05, 0x8c, 0x09, 0xfb, 0x09, 0xfc, 0x09, 0xfd, 0x81, 0x02, // symbology
        0x95, 0x38, 0x09, 0xfe, 0x82, 0x02, 0x01, // decoded data
        0x95, 0x01, 0x75, 0x01, 0x09, 0xff, 0x81, 0x02, // continues
        0x75, 0x07, 0x81, 0x03, 0xc0, 0xc0,
    ];

    fn report(code: &[u8], more: bool) -> Vec<u8> {
        let mut report = vec![2, code.len() as u8, b']', b'E', b'0'];
        report.extend(code);
        report.resize(5 + 56, 0);
        report.push(u8::from(more));
        report
    }

    #[test]
    fn finds_the_code_where_the_scanner_says_it_is() {
        let layout = layout(TYPICAL).unwrap();
        assert_eq!(
            layout.read(&report(b"6130234001234", false)).unwrap(),
            (&b"6130234001234"[..], false)
        );
        assert!(layout.read(&report(&[b'7'; 56], true)).unwrap().1);
        assert!(layout.read(&[3, 1, 2]).is_none(), "another report");
        assert!(layout.read(&[2]).is_none(), "a short report");
    }

    #[test]
    fn manages_without_a_length() {
        let descriptor = [
            0x05, 0x8c, 0x09, 0x02, 0xa1, 0x01, 0x75, 0x08, 0x95, 0x20, 0x09, 0xfe, 0x81, 0x02,
            0xc0,
        ];
        let mut report = b"6130234001234".to_vec();
        report.resize(32, 0);
        assert_eq!(layout(&descriptor).unwrap().read(&report).unwrap().0, b"6130234001234");
    }

    #[test]
    fn refuses_what_is_not_a_scanner_or_not_whole() {
        let keyboard =
            [0x05, 0x01, 0x09, 0x06, 0xa1, 0x01, 0x75, 0x08, 0x95, 0x06, 0x81, 0x00, 0xc0];
        assert_eq!(layout(&keyboard), None);
        for end in 0..TYPICAL.len() {
            let _ = layout(&TYPICAL[..end]);
        }
    }
}
