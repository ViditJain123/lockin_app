import { Ionicons } from '@expo/vector-icons';
import { ResizeMode, Video } from 'expo-av';
import { useRouter } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Fonts } from '@/constants/Fonts';
import { RADIUS, T } from '@/constants/Theme';
import { buttonPress, optionSelect } from '@/lib/haptics';
import { completeSession } from '@/lib/postSession';
import { usePostSessionStore } from '@/store/usePostSessionStore';
import { MAX_TAG_LENGTH, orderedTags, useTagStore } from '@/store/useTagStore';

const NOTE_MAX = 280;

function fmtDuration(sec: number) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (h) return `${h}h ${m}m`;
  if (m) return `${m}m`;
  return `${sec}s`;
}

export default function SessionSaveScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const draft = usePostSessionStore((s) => s.draft);
  const patchDraft = usePostSessionStore((s) => s.patchDraft);
  const tags = useTagStore((s) => s.tags);
  const recent = useTagStore((s) => s.recent);
  const addTag = useTagStore((s) => s.addTag);
  const removeTag = useTagStore((s) => s.removeTag);

  const [creating, setCreating] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [saving, setSaving] = useState<'post' | 'save' | null>(null);
  const noteRef = useRef<TextInput>(null);

  const list = useMemo(() => orderedTags(tags, recent), [tags, recent]);

  if (!draft) {
    return (
      <View style={[styles.root, styles.center]}>
        <Text style={styles.label}>Nothing to save.</Text>
      </View>
    );
  }

  const videoUri = draft.renderedUri ?? draft.originalUri;

  const createTag = () => {
    const tag = addTag(newTag);
    setNewTag('');
    setCreating(false);
    if (tag) {
      optionSelect();
      patchDraft({ tag });
    }
  };

  const toggleTag = (t: string) => {
    optionSelect();
    patchDraft({ tag: draft.tag === t ? null : t });
  };

  const confirmRemove = (t: string) =>
    Alert.alert(`Delete "${t}"?`, 'It will be removed from your tag list.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          removeTag(t);
          if (draft.tag === t) patchDraft({ tag: null });
        },
      },
    ]);

  const finish = async (post: boolean) => {
    if (saving) return;
    buttonPress();
    setSaving(post ? 'post' : 'save');
    try {
      await completeSession({ post });
      router.replace({ pathname: '/session-share', params: { posted: post ? '1' : '0' } } as any);
    } catch (e) {
      Alert.alert("Couldn't save", (e as Error)?.message ?? 'Please try again.');
      setSaving(null);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} style={styles.back} accessibilityRole="button" accessibilityLabel="Back to editing">
          <Ionicons name="chevron-back" size={26} color={T.ink} />
        </Pressable>
        <Text style={styles.title}>Save session</Text>
        <View style={styles.back} />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
          <View style={styles.previewWrap}>
            <View style={styles.preview}>
              <Video source={{ uri: videoUri }} style={StyleSheet.absoluteFill} resizeMode={ResizeMode.COVER} shouldPlay isLooping />
            </View>
            <View style={styles.durationChip}>
              <Ionicons name="time" size={13} color={T.yellow} />
              <Text style={styles.durationText}>{fmtDuration(draft.lockedInSeconds)} locked in</Text>
            </View>
          </View>

          {/* Tag */}
          <Text style={styles.label}>What were you working on?</Text>
          <View style={styles.tags}>
            {list.map((t) => {
              const on = draft.tag === t;
              return (
                <Pressable
                  key={t}
                  onPress={() => toggleTag(t)}
                  onLongPress={() => confirmRemove(t)}
                  style={[styles.tag, on && styles.tagOn]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: on }}
                  accessibilityHint="Long press to delete"
                >
                  <Text style={[styles.tagText, on && styles.tagTextOn]}>#{t}</Text>
                </Pressable>
              );
            })}
            {creating ? (
              <View style={[styles.tag, styles.tagInputWrap]}>
                <Text style={styles.tagText}>#</Text>
                <TextInput
                  value={newTag}
                  onChangeText={setNewTag}
                  autoFocus
                  maxLength={MAX_TAG_LENGTH}
                  placeholder="New tag"
                  placeholderTextColor={T.inkMute}
                  keyboardAppearance="dark"
                  returnKeyType="done"
                  onSubmitEditing={createTag}
                  onBlur={() => (newTag.trim() ? createTag() : setCreating(false))}
                  style={styles.tagInput}
                />
              </View>
            ) : (
              <Pressable onPress={() => setCreating(true)} style={[styles.tag, styles.tagAdd]} accessibilityRole="button" accessibilityLabel="Create a tag">
                <Ionicons name="add" size={16} color={T.orange} />
                <Text style={[styles.tagText, { color: T.orange }]}>New tag</Text>
              </Pressable>
            )}
          </View>

          {/* Note */}
          <Text style={[styles.label, { marginTop: 22 }]}>Note</Text>
          <Pressable onPress={() => noteRef.current?.focus()} style={styles.noteBox}>
            <TextInput
              ref={noteRef}
              value={draft.note}
              onChangeText={(note) => patchDraft({ note: note.slice(0, NOTE_MAX) })}
              placeholder="What did you get done? Anything to remember?"
              placeholderTextColor={T.inkMute}
              multiline
              keyboardAppearance="dark"
              style={styles.noteInput}
            />
            <Text style={styles.counter}>
              {draft.note.length}/{NOTE_MAX}
            </Text>
          </Pressable>
        </ScrollView>

        <View style={[styles.footer, { paddingBottom: insets.bottom + 10 }]}>
          <Pressable onPress={() => finish(true)} disabled={!!saving} style={({ pressed }) => [styles.post, pressed && { opacity: 0.85 }]} accessibilityRole="button">
            {saving === 'post' ? (
              <ActivityIndicator color={T.white} />
            ) : (
              <>
                <Ionicons name="paper-plane" size={18} color={T.white} />
                <Text style={styles.postText}>Post to story</Text>
              </>
            )}
          </Pressable>
          <Pressable onPress={() => finish(false)} disabled={!!saving} hitSlop={8} style={styles.saveOnly} accessibilityRole="button">
            {saving === 'save' ? <ActivityIndicator color={T.inkSoft} size="small" /> : <Text style={styles.saveOnlyText}>Save without posting</Text>}
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: T.canvas },
  center: { alignItems: 'center', justifyContent: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingBottom: 8,
  },
  back: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: Fonts.bold, fontSize: 18, color: T.ink },
  scroll: { paddingHorizontal: 20, paddingBottom: 24 },
  previewWrap: { alignItems: 'center', marginTop: 4, marginBottom: 22 },
  preview: {
    width: '52%',
    aspectRatio: 9 / 16,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: T.card,
    borderWidth: 1,
    borderColor: T.lineStrong,
  },
  durationChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: T.card,
  },
  durationText: { fontFamily: Fonts.bold, fontSize: 13, color: T.ink },
  label: { fontFamily: Fonts.bold, fontSize: 15, color: T.ink, marginBottom: 10 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 36,
    paddingHorizontal: 14,
    borderRadius: 18,
    backgroundColor: T.card,
    borderWidth: 1,
    borderColor: T.lineStrong,
  },
  tagOn: { backgroundColor: T.orange, borderColor: T.orange },
  tagAdd: { borderStyle: 'dashed', borderColor: 'rgba(255,102,0,0.6)', backgroundColor: 'transparent' },
  tagText: { fontFamily: Fonts.bold, fontSize: 14, color: T.inkSoft },
  tagTextOn: { color: T.white },
  tagInputWrap: { borderColor: T.orange, minWidth: 120 },
  tagInput: { fontFamily: Fonts.bold, fontSize: 14, color: T.ink, minWidth: 90, padding: 0 },
  noteBox: {
    minHeight: 110,
    borderRadius: RADIUS.md,
    backgroundColor: T.card,
    borderWidth: 1,
    borderColor: T.lineStrong,
    padding: 14,
  },
  noteInput: { fontFamily: Fonts.medium, fontSize: 15, lineHeight: 21, color: T.ink, minHeight: 64, padding: 0, textAlignVertical: 'top' },
  counter: { alignSelf: 'flex-end', fontFamily: Fonts.monoMedium, fontSize: 11, color: T.inkMute, marginTop: 6 },
  footer: {
    paddingHorizontal: 20,
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: T.line,
    backgroundColor: T.canvas,
  },
  post: {
    height: 56,
    borderRadius: 18,
    backgroundColor: T.orange,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  postText: { fontFamily: Fonts.bold, fontSize: 17, color: T.white },
  saveOnly: { alignItems: 'center', paddingVertical: 12 },
  saveOnlyText: { fontFamily: Fonts.semiBold, fontSize: 14, color: T.inkSoft },
});
