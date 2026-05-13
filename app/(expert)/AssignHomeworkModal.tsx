import React, { useState } from "react";
import {
  View, Text, StyleSheet, TouchableOpacity, Modal, TextInput,
  ScrollView, ActivityIndicator, Alert, Platform, KeyboardAvoidingView, Switch,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "@/lib/query-client";
import Colors from "@/constants/colors";

type Worksheet = { id: number; title: string; description: string; fileName: string; fileType: string };

const FREQUENCIES = ["Daily", "Weekly", "Hourly", "Custom"] as const;
type Frequency = typeof FREQUENCIES[number];

interface Props {
  visible: boolean;
  patientId: number;
  onClose: () => void;
  onAssigned: () => void;
}

export default function AssignHomeworkModal({ visible, patientId, onClose, onAssigned }: Props) {
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();

  const [type, setType] = useState<"activity" | "worksheet">("activity");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [repetition, setRepetition] = useState("");
  const [quantity, setQuantity] = useState("");
  const [frequency, setFrequency] = useState<Frequency | "">("");
  const [selectedWsId, setSelectedWsId] = useState<number | null>(null);
  const [allowMultipleSubmissions, setAllowMultipleSubmissions] = useState(false);
  const [saving, setSaving] = useState(false);

  const { data: worksheets = [] } = useQuery<Worksheet[]>({
    queryKey: ["/api/worksheets"],
    enabled: visible,
  });

  function reset() {
    setType("activity");
    setTitle("");
    setDescription("");
    setRepetition("");
    setQuantity("");
    setFrequency("");
    setSelectedWsId(null);
    setAllowMultipleSubmissions(false);
    setSaving(false);
  }

  async function handleAssign() {
    if (type === "activity" && !title.trim()) {
      Alert.alert("Missing info", "Please enter a title for the activity.");
      return;
    }
    if (type === "worksheet" && !selectedWsId) {
      Alert.alert("Missing info", "Please select a worksheet.");
      return;
    }
    setSaving(true);
    try {
      await apiRequest("POST", `/api/expert/private-patients/${patientId}/homework`, {
        type,
        title: type === "activity" ? title.trim() : (worksheets.find(w => w.id === selectedWsId)?.title ?? ""),
        description: description.trim() || null,
        worksheetId: type === "worksheet" ? selectedWsId : null,
        repetition: repetition ? parseInt(repetition, 10) : null,
        quantity: quantity ? parseInt(quantity, 10) : null,
        frequency: frequency || null,
        allowMultipleSubmissions,
      });
      qc.invalidateQueries({ queryKey: [`/api/expert/private-patients/${patientId}/homework`] });
      reset();
      onAssigned();
    } catch (e: any) {
      Alert.alert("Error", e.message ?? "Failed to assign homework.");
    } finally {
      setSaving(false);
    }
  }

  function handleClose() {
    reset();
    onClose();
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={handleClose}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View style={[s.container, { paddingTop: Platform.OS === "web" ? insets.top + 16 : 0 }]}>
          {/* Header */}
          <View style={s.header}>
            <TouchableOpacity onPress={handleClose} hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}>
              <Ionicons name="close" size={24} color={Colors.textPrimary} />
            </TouchableOpacity>
            <Text style={s.headerTitle}>Assign Homework</Text>
            <View style={{ width: 24 }} />
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={s.body} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            {/* Type toggle */}
            <Text style={s.label}>Task Type</Text>
            <View style={s.toggleRow}>
              {(["activity", "worksheet"] as const).map(t => (
                <TouchableOpacity
                  key={t}
                  style={[s.toggleBtn, type === t && s.toggleBtnActive]}
                  onPress={() => setType(t)}
                  activeOpacity={0.8}
                >
                  <Ionicons
                    name={t === "activity" ? "flash-outline" : "layers-outline"}
                    size={16}
                    color={type === t ? "#fff" : Colors.textSecondary}
                  />
                  <Text style={[s.toggleText, type === t && s.toggleTextActive]}>
                    {t === "activity" ? "Activity" : "Worksheet"}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {type === "activity" ? (
              <>
                <Text style={s.label}>Title *</Text>
                <TextInput
                  style={s.input}
                  placeholder="e.g. Daily journaling"
                  placeholderTextColor={Colors.textLight}
                  value={title}
                  onChangeText={setTitle}
                />

                <Text style={s.label}>Description</Text>
                <TextInput
                  style={[s.input, s.textArea]}
                  placeholder="Instructions or details…"
                  placeholderTextColor={Colors.textLight}
                  value={description}
                  onChangeText={setDescription}
                  multiline
                  numberOfLines={3}
                />

                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>Repetitions</Text>
                    <TextInput
                      style={s.input}
                      placeholder="e.g. 10"
                      placeholderTextColor={Colors.textLight}
                      value={repetition}
                      onChangeText={v => setRepetition(v.replace(/[^0-9]/g, ""))}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={{ width: 12 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>Quantity</Text>
                    <TextInput
                      style={s.input}
                      placeholder="e.g. 3"
                      placeholderTextColor={Colors.textLight}
                      value={quantity}
                      onChangeText={v => setQuantity(v.replace(/[^0-9]/g, ""))}
                      keyboardType="numeric"
                    />
                  </View>
                </View>

                <Text style={s.label}>Frequency</Text>
                <View style={s.chipRow}>
                  {FREQUENCIES.map(f => (
                    <TouchableOpacity
                      key={f}
                      style={[s.chip, frequency === f && s.chipActive]}
                      onPress={() => setFrequency(prev => prev === f ? "" : f)}
                      activeOpacity={0.8}
                    >
                      <Text style={[s.chipText, frequency === f && s.chipTextActive]}>{f}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            ) : (
              <>
                <Text style={s.label}>Select Worksheet *</Text>
                {worksheets.length === 0 ? (
                  <View style={s.emptyWs}>
                    <Ionicons name="layers-outline" size={28} color={Colors.textLight} />
                    <Text style={s.emptyWsText}>No worksheets available. Ask admin to upload some.</Text>
                  </View>
                ) : (
                  worksheets.map(ws => (
                    <TouchableOpacity
                      key={ws.id}
                      style={[s.wsCard, selectedWsId === ws.id && s.wsCardActive]}
                      onPress={() => setSelectedWsId(prev => prev === ws.id ? null : ws.id)}
                      activeOpacity={0.8}
                    >
                      <View style={[s.wsIcon, { backgroundColor: selectedWsId === ws.id ? Colors.primary + "20" : "#F3F4F6" }]}>
                        <Ionicons name="layers-outline" size={18} color={selectedWsId === ws.id ? Colors.primary : Colors.textSecondary} />
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.wsTitle, selectedWsId === ws.id && { color: Colors.primary }]} numberOfLines={1}>
                          {ws.title}
                        </Text>
                        {!!ws.description && (
                          <Text style={s.wsDesc} numberOfLines={1}>{ws.description}</Text>
                        )}
                      </View>
                      {selectedWsId === ws.id && (
                        <Ionicons name="checkmark-circle" size={20} color={Colors.primary} />
                      )}
                    </TouchableOpacity>
                  ))
                )}

                <Text style={s.label}>Note / Instructions</Text>
                <TextInput
                  style={[s.input, s.textArea]}
                  placeholder="Optional note for the patient…"
                  placeholderTextColor={Colors.textLight}
                  value={description}
                  onChangeText={setDescription}
                  multiline
                  numberOfLines={3}
                />

                <View style={s.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>Repetitions</Text>
                    <TextInput
                      style={s.input}
                      placeholder="e.g. 10"
                      placeholderTextColor={Colors.textLight}
                      value={repetition}
                      onChangeText={v => setRepetition(v.replace(/[^0-9]/g, ""))}
                      keyboardType="numeric"
                    />
                  </View>
                  <View style={{ width: 12 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.label}>Quantity</Text>
                    <TextInput
                      style={s.input}
                      placeholder="e.g. 3"
                      placeholderTextColor={Colors.textLight}
                      value={quantity}
                      onChangeText={v => setQuantity(v.replace(/[^0-9]/g, ""))}
                      keyboardType="numeric"
                    />
                  </View>
                </View>

                <Text style={s.label}>Frequency</Text>
                <View style={s.chipRow}>
                  {FREQUENCIES.map(f => (
                    <TouchableOpacity
                      key={f}
                      style={[s.chip, frequency === f && s.chipActive]}
                      onPress={() => setFrequency(prev => prev === f ? "" : f)}
                      activeOpacity={0.8}
                    >
                      <Text style={[s.chipText, frequency === f && s.chipTextActive]}>{f}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </>
            )}

            {/* Multiple submissions toggle */}
            <View style={s.toggleSwitchRow}>
              <View style={{ flex: 1 }}>
                <Text style={s.toggleSwitchLabel}>Allow Multiple Submissions</Text>
                <Text style={s.toggleSwitchSub}>Patient can submit more than once and build a history of reports</Text>
              </View>
              <Switch
                value={allowMultipleSubmissions}
                onValueChange={setAllowMultipleSubmissions}
                trackColor={{ false: Colors.borderLight, true: Colors.primary + "80" }}
                thumbColor={allowMultipleSubmissions ? Colors.primary : "#fff"}
              />
            </View>

            <View style={{ height: 24 }} />
          </ScrollView>

          {/* Footer */}
          <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 16) }]}>
            <TouchableOpacity style={s.cancelBtn} onPress={handleClose} activeOpacity={0.8}>
              <Text style={s.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[s.saveBtn, saving && { opacity: 0.6 }]}
              onPress={handleAssign}
              disabled={saving}
              activeOpacity={0.8}
            >
              {saving
                ? <ActivityIndicator size="small" color="#fff" />
                : <Text style={s.saveText}>Assign</Text>
              }
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#fff" },
  header: {
    flexDirection: "row", alignItems: "center", justifyContent: "space-between",
    padding: 20, borderBottomWidth: 1, borderBottomColor: Colors.borderLight,
  },
  headerTitle: { fontSize: 17, fontFamily: "Inter_700Bold", color: Colors.textPrimary },
  body: { padding: 20 },
  label: { fontSize: 13, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary, marginBottom: 8, marginTop: 16 },
  input: {
    borderWidth: 1, borderColor: Colors.borderLight, borderRadius: 12,
    paddingHorizontal: 14, paddingVertical: 12,
    fontSize: 15, fontFamily: "Inter_400Regular", color: Colors.textPrimary,
    backgroundColor: "#FAFAFA",
  },
  textArea: { minHeight: 80, textAlignVertical: "top", paddingTop: 12 },
  row: { flexDirection: "row" },

  toggleRow: { flexDirection: "row", gap: 10, marginTop: 4 },
  toggleBtn: {
    flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6,
    paddingVertical: 11, borderRadius: 12,
    borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: "#FAFAFA",
  },
  toggleBtnActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  toggleText: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  toggleTextActive: { color: "#fff" },

  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
    borderWidth: 1, borderColor: Colors.borderLight, backgroundColor: "#FAFAFA",
  },
  chipActive: { backgroundColor: Colors.primary, borderColor: Colors.primary },
  chipText: { fontSize: 13, fontFamily: "Inter_500Medium", color: Colors.textSecondary },
  chipTextActive: { color: "#fff" },

  wsCard: {
    flexDirection: "row", alignItems: "center", gap: 12, padding: 14,
    borderRadius: 12, borderWidth: 1, borderColor: Colors.borderLight, marginBottom: 8,
    backgroundColor: "#FAFAFA",
  },
  wsCardActive: { borderColor: Colors.primary, backgroundColor: Colors.primary + "08" },
  wsIcon: { width: 36, height: 36, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  wsTitle: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary },
  wsDesc: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, marginTop: 2 },
  emptyWs: { alignItems: "center", paddingVertical: 24, gap: 8 },
  emptyWsText: { fontSize: 13, fontFamily: "Inter_400Regular", color: Colors.textLight, textAlign: "center" },

  toggleSwitchRow: {
    flexDirection: "row", alignItems: "center", gap: 12, marginTop: 20,
    backgroundColor: "#F9FAFB", borderRadius: 12, padding: 14,
    borderWidth: 1, borderColor: Colors.borderLight,
  },
  toggleSwitchLabel: { fontSize: 14, fontFamily: "Inter_600SemiBold", color: Colors.textPrimary, marginBottom: 2 },
  toggleSwitchSub: { fontSize: 12, fontFamily: "Inter_400Regular", color: Colors.textLight, lineHeight: 16 },

  footer: {
    flexDirection: "row", gap: 12, padding: 20, paddingTop: 12,
    borderTopWidth: 1, borderTopColor: Colors.borderLight,
  },
  cancelBtn: {
    flex: 1, paddingVertical: 13, borderRadius: 12,
    borderWidth: 1, borderColor: Colors.borderLight, alignItems: "center",
  },
  cancelText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: Colors.textSecondary },
  saveBtn: { flex: 2, paddingVertical: 13, borderRadius: 12, backgroundColor: Colors.primary, alignItems: "center" },
  saveText: { fontSize: 15, fontFamily: "Inter_600SemiBold", color: "#fff" },
});
