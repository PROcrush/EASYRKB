//! An unsuccessful update must leave the last usable USB generation intact.
#![allow(clippy::pedantic, clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use rbl_export::{export_cancellable, export_with_options, CompatibilityFormat, ExportError, ExportOptions, SourcePlaylist, SourceTrack};
use std::{cell::Cell, collections::BTreeMap, fs, path::{Path, PathBuf}};

fn files(root: &Path) -> BTreeMap<PathBuf, Vec<u8>> {
    fn visit(root: &Path, at: &Path, out: &mut BTreeMap<PathBuf, Vec<u8>>) {
        for entry in fs::read_dir(at).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() { visit(root, &path, out); }
            else { out.insert(path.strip_prefix(root).unwrap().to_owned(), fs::read(path).unwrap()); }
        }
    }
    let mut out = BTreeMap::new();
    visit(root, root, &mut out);
    out
}

fn track(root: &Path, id: u64) -> SourceTrack {
    let source_path = root.join(format!("{id}.flac"));
    fs::write(&source_path, include_bytes!("../../rbl-audio/tests/fixtures/stereo-96k.flac")).unwrap();
    SourceTrack {
        id, source_path, title: format!("Track {id}"), artist: "Fixture".into(),
        analysis: vec![("DAT".into(), rbl_anlz::AnlzBuilder::new().path("/source.flac").finish())],
        ..Default::default()
    }
}

#[test]
fn corrupt_header_and_decode_failure_preserve_every_published_file() {
    for damage in ["header", "packets"] {
        for keep_unlisted in [false, true] {
            let source = tempfile::tempdir().unwrap();
            let usb = tempfile::tempdir().unwrap();
            let tracks = [track(source.path(), 1), track(source.path(), 2)];
            let playlists = [SourcePlaylist { id: 1, name: "Set".into(), track_indices: vec![0, 1], ..Default::default() }];
            let options = ExportOptions { compatibility: Some(CompatibilityFormat::Wav), keep_unlisted, ..Default::default() };
            export_with_options(usb.path(), &tracks, &playlists, &[], &options, &mut |_| {}).unwrap();
            let before = files(usb.path());
            // A valid metadata change must also remain unpublished if the second track fails.
            let mut changed = tracks.clone();
            changed[0].title = "Updated title".into();
            if damage == "header" {
                fs::write(&tracks[1].source_path, b"damaged flac").unwrap();
            } else {
                let mut bytes = fs::read(&tracks[1].source_path).unwrap();
                bytes.truncate(bytes.len() - 80);
                fs::write(&tracks[1].source_path, bytes).unwrap();
                assert!(rbl_audio::compatibility::needs_conversion(&tracks[1].source_path).unwrap());
            }
            let result = export_with_options(usb.path(), &changed, &playlists, &[], &options, &mut |_| {});
            assert!(matches!(result, Err(ExportError::Conflict(_))), "{damage}: {result:?}");
            assert_eq!(files(usb.path()), before, "{damage}, keep_unlisted={keep_unlisted}");
        }
    }
}

#[test]
fn a_source_lost_during_copy_aborts_instead_of_deleting_the_previous_copy() {
    let source = tempfile::tempdir().unwrap();
    let usb = tempfile::tempdir().unwrap();
    let tracks = [track(source.path(), 1), track(source.path(), 2)];
    let options = ExportOptions::default();
    export_with_options(usb.path(), &tracks, &[], &[], &options, &mut |_| {}).unwrap();
    let before = files(usb.path());
    fs::write(&tracks[1].source_path, vec![3; 16384]).unwrap();
    let result = export_with_options(usb.path(), &tracks, &[], &[], &options, &mut |progress| {
        if progress.stage == "copying" && progress.title == "Track 2" {
            fs::remove_file(&tracks[1].source_path).unwrap();
        }
    });
    assert!(matches!(result, Err(ExportError::Conflict(_))), "{result:?}");
    assert_eq!(files(usb.path()), before);
}

#[test]
fn cancellation_inside_a_large_file_keeps_the_previous_generation() {
    let source = tempfile::tempdir().unwrap();
    let usb = tempfile::tempdir().unwrap();
    let tracks = [track(source.path(), 1)];
    let options = ExportOptions::default();
    export_with_options(usb.path(), &tracks, &[], &[], &options, &mut |_| {}).unwrap();
    let before = files(usb.path());
    fs::write(&tracks[0].source_path, vec![7; 8 * 1024 * 1024]).unwrap();
    let copying = Cell::new(false);
    let chunks = Cell::new(0);
    let result = export_cancellable(usb.path(), &tracks, &[], &[], &options, &mut |p| {
        copying.set(p.stage == "copying");
    }, &|| {
        if copying.get() { chunks.set(chunks.get() + 1); }
        chunks.get() >= 3
    });
    assert!(matches!(result, Err(ExportError::Cancelled)), "{result:?}");
    assert_eq!(chunks.get(), 3, "cancelled in the file loop, before all eight chunks were copied");
    assert_eq!(files(usb.path()), before);
}

#[test]
fn analysis_paths_are_read_only_when_their_track_is_exported() {
    let source = tempfile::tempdir().unwrap();
    let usb = tempfile::tempdir().unwrap();
    let mut tracks = [track(source.path(), 1), track(source.path(), 2)];
    let delayed = source.path().join("late.DAT");
    let bytes = std::mem::take(&mut tracks[1].analysis).remove(0).1;
    tracks[1].analysis_files.push(("DAT".into(), delayed.clone()));
    let result = export_with_options(usb.path(), &tracks, &[], &[], &ExportOptions::default(), &mut |p| {
        if p.stage == "checking" && p.title == "Track 2" {
            fs::write(&delayed, &bytes).unwrap();
        }
    }).unwrap();
    assert_eq!(result.tracks, 2);
    assert_eq!(result.analysis_files, 2);
    assert!(rbl_export::verify(usb.path()).unwrap().is_ok());
}
