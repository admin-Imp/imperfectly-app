// Smoke test for the 1-hour push reminder pipeline. Stubs the Expo HTTP
// endpoint and the storage layer so we can exercise the cron tick logic
// end-to-end without touching the network or DB.
//
// Run with: npx tsx scripts/test-push-starting-soon.ts

import { sendStartingSoonPushForAppointment } from "../server/push/notifications";
import { storage } from "../server/storage";

function assert(cond: boolean, msg: string): void {
  if (!cond) {
    console.error("FAIL:", msg);
    process.exitCode = 1;
  } else {
    console.log("PASS:", msg);
  }
}

// Stub `fetch` so we can capture the Expo push payload without making a
// real network call. Returns a successful ticket per message.
function stubFetch(captured: { calls: any[] }, opts?: { errorAt?: number }) {
  const original = (globalThis as any).fetch;
  let n = 0;
  (globalThis as any).fetch = async (url: string, init: any) => {
    n += 1;
    captured.calls.push({ url, body: JSON.parse(init.body) });
    if (opts?.errorAt && n === opts.errorAt) {
      return new Response("server kaboom", { status: 500 });
    }
    const messages = JSON.parse(init.body);
    const data = messages.map(() => ({ status: "ok", id: "fake-receipt-id" }));
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };
  return () => {
    (globalThis as any).fetch = original;
  };
}

// Override storage methods for the duration of one test case. Returns a
// restore function.
function stubStorage(overrides: Record<string, any>) {
  const original: Record<string, any> = {};
  for (const key of Object.keys(overrides)) {
    original[key] = (storage as any)[key];
    (storage as any)[key] = overrides[key];
  }
  return () => {
    for (const key of Object.keys(original)) {
      (storage as any)[key] = original[key];
    }
  };
}

async function testHappyPath() {
  const captured = { calls: [] as any[] };
  const restoreFetch = stubFetch(captured);
  const restoreStorage = stubStorage({
    getAppointmentById: async () => ({
      id: 99,
      userId: "user-1",
      status: "Confirmed",
      appointmentDate: "2099-01-01",
      appointmentTime: "10:30 AM",
      mode: "Online",
      meetingLink: "https://meet.example.com/abc",
      doctorId: 1,
    }),
    getUserById: async () => ({ id: "user-1", fullName: "Pat", email: "p@x.com", phone: "" }),
    getDoctorById: async () => ({ id: 1, name: "Dr. X", email: "dx@x.com", expertType: "Therapist" }),
    getServiceById: async () => null,
    getPackageById: async () => null,
    getUserPushTokens: async () => ["ExponentPushToken[abcdef1234567890]"],
    deleteUserPushToken: async () => {},
  });
  try {
    const result = await sendStartingSoonPushForAppointment(99, {
      appointmentDate: "2099-01-01",
      appointmentTime: "10:30 AM",
    });
    assert(result.ok === true, "happy path returns ok");
    assert(captured.calls.length === 1, "exactly one Expo push call made");
    const body = captured.calls[0].body;
    assert(Array.isArray(body) && body.length === 1, "request body is one-message array");
    assert(body[0].to === "ExponentPushToken[abcdef1234567890]", "targets the registered token");
    assert(typeof body[0].title === "string" && body[0].title.includes("1 hour"), "title mentions the 1-hour window");
    assert(body[0].data?.type === "appointment-starting-soon", "data.type tag set for tap-handler");
    assert(body[0].data?.meetingLink === "https://meet.example.com/abc", "data.meetingLink propagated for online sessions");
    assert(body[0].data?.appointmentId === 99, "data.appointmentId propagated");
  } finally {
    restoreFetch();
    restoreStorage();
  }
}

async function testNoTokensIsGracefulSuccess() {
  const captured = { calls: [] as any[] };
  const restoreFetch = stubFetch(captured);
  const restoreStorage = stubStorage({
    getAppointmentById: async () => ({
      id: 100,
      userId: "user-2",
      status: "Pending",
      appointmentDate: "2099-01-01",
      appointmentTime: "11:00 AM",
      mode: "Online",
      meetingLink: null,
      doctorId: 1,
    }),
    getUserById: async () => ({ id: "user-2", fullName: "Pat2", email: "p2@x.com", phone: "" }),
    getDoctorById: async () => ({ id: 1, name: "Dr. Y", email: "dy@x.com", expertType: "Counselor" }),
    getServiceById: async () => null,
    getPackageById: async () => null,
    getUserPushTokens: async () => [],
    deleteUserPushToken: async () => {},
  });
  try {
    const result = await sendStartingSoonPushForAppointment(100);
    assert(result.ok === true, "no-tokens path returns ok (graceful fallback)");
    assert(captured.calls.length === 0, "no Expo HTTP call when there are zero tokens");
  } finally {
    restoreFetch();
    restoreStorage();
  }
}

async function testCancelledIsSkipped() {
  const captured = { calls: [] as any[] };
  const restoreFetch = stubFetch(captured);
  const restoreStorage = stubStorage({
    getAppointmentById: async () => ({
      id: 101,
      userId: "user-3",
      status: "Cancelled",
      appointmentDate: "2099-01-01",
      appointmentTime: "12:00 PM",
      mode: "Online",
      meetingLink: null,
      doctorId: 1,
    }),
    getUserById: async () => null,
    getDoctorById: async () => null,
    getServiceById: async () => null,
    getPackageById: async () => null,
    getUserPushTokens: async () => ["ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]"],
    deleteUserPushToken: async () => {},
  });
  try {
    const result = await sendStartingSoonPushForAppointment(101, {
      appointmentDate: "2099-01-01",
      appointmentTime: "12:00 PM",
    });
    assert(result.ok === false && (result as any).reason === "cancelled", "cancelled appointment short-circuits with reason='cancelled'");
    assert(captured.calls.length === 0, "no Expo call for cancelled appointments");
  } finally {
    restoreFetch();
    restoreStorage();
  }
}

async function testRescheduledIsSkipped() {
  const captured = { calls: [] as any[] };
  const restoreFetch = stubFetch(captured);
  const restoreStorage = stubStorage({
    getAppointmentById: async () => ({
      id: 102,
      userId: "user-4",
      status: "Confirmed",
      appointmentDate: "2099-01-02",
      appointmentTime: "13:00",
      mode: "Online",
      meetingLink: null,
      doctorId: 1,
    }),
    getUserById: async () => null,
    getDoctorById: async () => null,
    getServiceById: async () => null,
    getPackageById: async () => null,
    getUserPushTokens: async () => ["ExponentPushToken[abcdef1234567890]"],
    deleteUserPushToken: async () => {},
  });
  try {
    const result = await sendStartingSoonPushForAppointment(102, {
      appointmentDate: "2099-01-01", // claimed snapshot vs live row drift
      appointmentTime: "10:00",
    });
    assert(result.ok === false && (result as any).reason === "rescheduled", "TOCTOU drift → reason='rescheduled'");
    assert(captured.calls.length === 0, "no Expo call when rescheduled mid-tick");
  } finally {
    restoreFetch();
    restoreStorage();
  }
}

async function testHttpFailureSurfacesAsSendFailed() {
  const captured = { calls: [] as any[] };
  const restoreFetch = stubFetch(captured, { errorAt: 1 });
  const restoreStorage = stubStorage({
    getAppointmentById: async () => ({
      id: 103,
      userId: "user-5",
      status: "Confirmed",
      appointmentDate: "2099-01-01",
      appointmentTime: "10:30 AM",
      mode: "Online",
      meetingLink: "https://meet.example.com/zzz",
      doctorId: 1,
    }),
    getUserById: async () => ({ id: "user-5", fullName: "Pat5", email: "p5@x.com", phone: "" }),
    getDoctorById: async () => ({ id: 1, name: "Dr. Z", email: "dz@x.com", expertType: "Counselor" }),
    getServiceById: async () => null,
    getPackageById: async () => null,
    getUserPushTokens: async () => ["ExponentPushToken[abcdef1234567890]"],
    deleteUserPushToken: async () => {},
  });
  try {
    const result = await sendStartingSoonPushForAppointment(103);
    assert(result.ok === false && (result as any).reason === "send_failed", "5xx → reason='send_failed' so cron releases the claim");
  } finally {
    restoreFetch();
    restoreStorage();
  }
}

async function testDeviceNotRegisteredEvictsToken() {
  const captured = { calls: [] as any[] };
  const evicted: string[] = [];

  const original = (globalThis as any).fetch;
  (globalThis as any).fetch = async (_url: string, init: any) => {
    captured.calls.push(JSON.parse(init.body));
    return new Response(
      JSON.stringify({
        data: [
          { status: "error", message: "device gone", details: { error: "DeviceNotRegistered" } },
          { status: "ok", id: "fake-id" },
        ],
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  };

  const restoreStorage = stubStorage({
    getAppointmentById: async () => ({
      id: 104,
      userId: "user-6",
      status: "Confirmed",
      appointmentDate: "2099-01-01",
      appointmentTime: "10:30 AM",
      mode: "Online",
      meetingLink: null,
      doctorId: 1,
    }),
    getUserById: async () => ({ id: "user-6", fullName: "Pat6", email: "p6@x.com", phone: "" }),
    getDoctorById: async () => ({ id: 1, name: "Dr. W", email: "dw@x.com", expertType: "Therapist" }),
    getServiceById: async () => null,
    getPackageById: async () => null,
    getUserPushTokens: async () => [
      "ExponentPushToken[deadbeef00000000000000]",
      "ExponentPushToken[abcdef1234567890]",
    ],
    deleteUserPushToken: async (t: string) => {
      evicted.push(t);
    },
  });

  try {
    const result = await sendStartingSoonPushForAppointment(104);
    assert(result.ok === true, "partial-failure batch still returns ok overall");
    assert(
      evicted.includes("ExponentPushToken[deadbeef00000000000000]"),
      "DeviceNotRegistered token is evicted from storage",
    );
    assert(!evicted.includes("ExponentPushToken[abcdef1234567890]"), "live token is not evicted");
  } finally {
    (globalThis as any).fetch = original;
    restoreStorage();
  }
}

async function main() {
  await testHappyPath();
  await testNoTokensIsGracefulSuccess();
  await testCancelledIsSkipped();
  await testRescheduledIsSkipped();
  await testHttpFailureSurfacesAsSendFailed();
  await testDeviceNotRegisteredEvictsToken();
  console.log(process.exitCode ? "FAILED" : "ALL PASS");
  process.exit(process.exitCode || 0);
}

main().catch((err) => {
  console.error("Unhandled error:", err);
  process.exit(1);
});
