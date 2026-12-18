
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');

const {
  Dentist,
  Appointment,
  Waitlist,
  Notification,
} = require('./models');

const {
  allSlots,
  dayClosedReason,
  slotError,
  nowIST,
  isDate,
} = require('./slots');

const app = express();

app.use(express.json());

app.use(cors({
  origin: process.env.CLIENT_ORIGIN
    ? process.env.CLIENT_ORIGIN.split(',').map((s) => s.trim())
    : true,
}));

// ---------- Common Helpers ----------

const fail = (status, msg) => {
  const e = new Error(msg);
  e.status = status;
  throw e;
};

const h = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

const reception = (req, res, next) => {
  const k = process.env.RECEPTION_KEY;

  if (!k) {
    return res.status(503).json({
      error: 'Reception login is not configured on the server.',
    });
  }

  if (req.get('x-reception-key') !== k) {
    return res.status(401).json({
      error: 'Invalid or missing reception key.',
    });
  }

  next();
};

const getDentist = async (id) => {
  if (!mongoose.isValidObjectId(id)) {
    fail(400, 'Please choose a dentist.');
  }

  const d = await Dentist.findById(id);

  if (!d) {
    fail(404, 'Dentist not found.');
  }

  return d;
};

const getAppt = async (id) => {
  if (!mongoose.isValidObjectId(id)) {
    fail(400, 'Invalid appointment.');
  }

  const a = await Appointment.findById(id);

  if (!a) {
    fail(404, 'Appointment not found.');
  }

  return a;
};

const checkPerson = ({ name, phone }) => {
  if (!name || name.trim().length < 2) {
    fail(400, 'Please enter the patient name.');
  }

  if (!/^\d{10}$/.test(phone || '')) {
    fail(400, 'Phone number must be exactly 10 digits.');
  }
};

// ---------- Notification Helper ----------

const createNotification = async ({
  recipientRole,
  recipientPhone = null,
  appointmentId,
  type,
  title,
  message,
}) => {
  try {
    await Notification.create({
      recipientRole,
      recipientPhone,
      appointment: appointmentId,
      type,
      title,
      message,
    });
  } catch (error) {
    console.error('Notification error:', error.message);
  }
};

// ---------- Basic Routes ----------

app.get('/', (req, res) => {
  res.json({
    ok: true,
    service: 'dental-booking-api',
  });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/reception/check', reception, (req, res) => {
  res.json({ ok: true });
});

// ---------- Dentists ----------

app.get('/api/dentists', h(async (req, res) => {
  res.json(await Dentist.find().sort('name'));
}));

app.patch('/api/dentists/:id', reception, h(async (req, res) => {
  const d = await getDentist(req.params.id);

  const { slotMinutes, workingDays } = req.body;

  if (slotMinutes !== undefined) {
    if (
      !Number.isInteger(slotMinutes) ||
      slotMinutes < 10 ||
      slotMinutes > 120
    ) {
      fail(400, 'Appointment length must be 10-120 minutes.');
    }

    d.slotMinutes = slotMinutes;
  }

  if (workingDays !== undefined) {
    if (
      !Array.isArray(workingDays) ||
      workingDays.some(
        (x) => !Number.isInteger(x) || x < 0 || x > 6
      )
    ) {
      fail(400, 'Invalid working days.');
    }

    d.workingDays = [...new Set(workingDays)].sort();
  }

  await d.save();

  res.json(d);
}));

app.post('/api/dentists/:id/leave', reception, h(async (req, res) => {
  const d = await getDentist(req.params.id);
  const { date } = req.body;

  if (!isDate(date) || date < nowIST().date) {
    fail(400, 'Choose today or a future date.');
  }

  await Dentist.updateOne(
    { _id: d._id },
    { $addToSet: { leaveDates: date } }
  );

  const affected = await Appointment.countDocuments({
    dentist: d._id,
    date,
    active: true,
  });

  res.json({
    ok: true,
    affectedAppointments: affected,
  });
}));

app.delete('/api/dentists/:id/leave/:date', reception, h(async (req, res) => {
  const d = await getDentist(req.params.id);

  await Dentist.updateOne(
    { _id: d._id },
    { $pull: { leaveDates: req.params.date } }
  );

  res.json({ ok: true });
}));

// ---------- Slots ----------

app.get('/api/slots', h(async (req, res) => {
  const d = await getDentist(req.query.dentistId);
  const { date } = req.query;

  const closedReason = dayClosedReason(d, date);

  if (closedReason) {
    return res.json({
      date,
      closedReason,
      slots: [],
      full: false,
    });
  }

  const taken = new Set(
    (
      await Appointment.find({
        dentist: d._id,
        date,
        active: true,
      }).select('time')
    ).map((a) => a.time)
  );

  const now = nowIST();

  const slots = allSlots(d.slotMinutes).map((time) => ({
    time,
    available:
      !taken.has(time) &&
      !(date === now.date && time <= now.time),
  }));

  res.json({
    date,
    closedReason: null,
    slots,
    full: slots.every((s) => !s.available),
  });
}));

// ---------- Appointments ----------

// Book an appointment

app.post('/api/appointments', h(async (req, res) => {
  const {
    dentistId,
    date,
    time,
    name,
    phone,
    reason,
  } = req.body;

  checkPerson(req.body);

  if (!reason || !reason.trim()) {
    fail(400, 'Please tell us the reason for the visit.');
  }

  const d = await getDentist(dentistId);

  const err = slotError(d, date, time);

  if (err) {
    fail(400, err);
  }

  const appt = await Appointment.create({
    dentist: d._id,
    date,
    time,
    name,
    phone,
    reason,
  });

  // Patient booking notification

  await createNotification({
    recipientRole: 'patient',
    recipientPhone: phone,
    appointmentId: appt._id,
    type: 'booking',
    title: 'Appointment Confirmed',
    message: `Your appointment with ${d.name} is confirmed for ${date} at ${time}.`,
  });

  // Receptionist booking notification

  await createNotification({
    recipientRole: 'receptionist',
    appointmentId: appt._id,
    type: 'booking',
    title: 'New Appointment',
    message: `${name} booked an appointment with ${d.name} on ${date} at ${time}.`,
  });

  res.status(201).json(appt);
}));

// View appointments

app.get('/api/appointments', h(async (req, res) => {
  const { phone, dentistId, date } = req.query;

  if (phone !== undefined) {
    if (!/^\d{10}$/.test(phone)) {
      fail(400, 'Phone number must be exactly 10 digits.');
    }

    const list = await Appointment.find({
      phone,
      status: 'booked',
      date: { $gte: nowIST().date },
    })
      .populate('dentist', 'name')
      .sort({ date: 1, time: 1 });

    return res.json(list);
  }

  reception(req, res, async () => {
    try {
      const d = await getDentist(dentistId);

      if (!isDate(date)) {
        fail(400, 'Please choose a valid date.');
      }

      res.json(
        await Appointment.find({
          dentist: d._id,
          date,
          status: { $ne: 'cancelled' },
        }).sort('time')
      );
    } catch (e) {
      res.status(e.status || 500).json({
        error: e.message,
      });
    }
  });
}));

// Cancel appointment

app.patch('/api/appointments/:id/cancel', h(async (req, res) => {
  const a = await getAppt(req.params.id);

  if (a.status !== 'booked') {
    fail(400, 'Only booked appointments can be cancelled.');
  }

  a.status = 'cancelled';
  a.active = false;

  await a.save();

  const dentist = await getDentist(a.dentist);

  await createNotification({
    recipientRole: 'receptionist',
    appointmentId: a._id,
    type: 'cancellation',
    title: 'Appointment Cancelled',
    message: `${a.name} cancelled the appointment with ${dentist.name} on ${a.date} at ${a.time}.`,
  });

  const waiting = await Waitlist.countDocuments({
    dentist: a.dentist,
    date: a.date,
  });

  res.json({
    ok: true,
    waitingCount: waiting,
  });
}));

// Mark appointment as no-show

app.patch('/api/appointments/:id/no-show', reception, h(async (req, res) => {
  const a = await getAppt(req.params.id);
  const now = nowIST();

  if (a.status !== 'booked') {
    fail(400, 'Only booked appointments can be marked as no-show.');
  }

  if (
    a.date > now.date ||
    (a.date === now.date && a.time > now.time)
  ) {
    fail(400, 'This appointment has not started yet.');
  }

  a.status = 'no-show';

  await a.save();

  res.json(a);
}));

// Mark treatment as completed

app.patch('/api/appointments/:id/treatment', reception, h(async (req, res) => {
  const a = await getAppt(req.params.id);

  if (a.status !== 'booked') {
    fail(400, 'Only booked appointments can be marked as treated.');
  }

  if (a.treatmentStatus === 'completed') {
    fail(400, 'Treatment is already marked as completed.');
  }

  a.treatmentStatus = 'completed';

  await a.save();

  await createNotification({
    recipientRole: 'patient',
    recipientPhone: a.phone,
    appointmentId: a._id,
    type: 'treatment_completed',
    title: 'Treatment Completed',
    message: `Your treatment for the appointment on ${a.date} at ${a.time} has been marked as completed.`,
  });

  res.json({
    ok: true,
    message: 'Treatment marked as completed.',
    appointment: a,
  });
}));

// Reschedule appointment

app.patch('/api/appointments/:id/reschedule', h(async (req, res) => {
  const a = await getAppt(req.params.id);

  if (a.status !== 'booked') {
    fail(400, 'Only booked appointments can be rescheduled.');
  }

  const d = await getDentist(a.dentist);

  const { date, time } = req.body;

  const err = slotError(d, date, time);

  if (err) {
    fail(400, err);
  }

  const updated = await Appointment.findOneAndUpdate(
    { _id: a._id, status: 'booked' },
    { date, time },
    { new: true }
  );

  if (!updated) {
    fail(409, 'This appointment can no longer be rescheduled.');
  }

  res.json(updated);
}));

// ---------- Notifications ----------

// Receptionist: view notifications

app.get('/api/notifications/reception', reception, h(async (req, res) => {
  const notifications = await Notification.find({
    recipientRole: 'receptionist',
  }).sort({ createdAt: -1 });

  res.json(notifications);
}));

// Receptionist: mark notification as read

app.patch('/api/notifications/:id/read', reception, h(async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    fail(400, 'Invalid notification.');
  }

  const notification = await Notification.findOneAndUpdate(
    {
      _id: req.params.id,
      recipientRole: 'receptionist',
    },
    { isRead: true },
    { new: true }
  );

  if (!notification) {
    fail(404, 'Notification not found.');
  }

  res.json({
    ok: true,
    notification,
  });
}));

// ---------- Waiting List ----------

app.post('/api/waitlist', h(async (req, res) => {
  checkPerson(req.body);

  const d = await getDentist(req.body.dentistId);

  const { date, name, phone } = req.body;

  const closed = dayClosedReason(d, date);

  if (closed) {
    fail(400, closed);
  }

  const taken = await Appointment.countDocuments({
    dentist: d._id,
    date,
    active: true,
  });

  if (taken < allSlots(d.slotMinutes).length) {
    fail(400, 'Slots are still available for this day. Please book one.');
  }

  if (await Waitlist.exists({
    dentist: d._id,
    date,
    phone,
  })) {
    fail(409, 'This number is already on the waiting list.');
  }

  res.status(201).json(
    await Waitlist.create({
      dentist: d._id,
      date,
      name,
      phone,
    })
  );
}));

app.get('/api/waitlist', reception, h(async (req, res) => {
  const d = await getDentist(req.query.dentistId);

  res.json(
    await Waitlist.find({
      dentist: d._id,
      date: req.query.date,
    }).sort('createdAt')
  );
}));

app.delete('/api/waitlist/:id', reception, h(async (req, res) => {
  await Waitlist.findByIdAndDelete(req.params.id);

  res.json({ ok: true });
}));

// ---------- Error Handling ----------

app.use((err, req, res, next) => {
  if (err.code === 11000) {
    return res.status(409).json({
      error: 'Sorry, that slot was just taken. Please pick another.',
    });
  }

  if (err.name === 'ValidationError') {
    return res.status(400).json({
      error: Object.values(err.errors)[0].message,
    });
  }

  if (err.status) {
    return res.status(err.status).json({
      error: err.message,
    });
  }

  console.error(err);

  res.status(500).json({
    error: 'Something went wrong on the server.',
  });
});

// ---------- Start Server ----------

async function start() {
  if (!process.env.RECEPTION_KEY) {
  throw new Error('RECEPTION_KEY is missing from backend/.env');
}
  if (!process.env.MONGODB_URI) {
    throw new Error(
      'MONGODB_URI is not set (copy .env.example to .env).'
    );
  }

  await mongoose.connect(process.env.MONGODB_URI);

  await Appointment.init();

  if ((await Dentist.countDocuments()) === 0) {
    await Dentist.create([
      {
        name: 'Dr. Priya Sharma',
        specialization: 'General dentistry',
        workingDays: [1, 2, 3, 4, 5],
      },
      {
        name: 'Dr. Arun Kumar',
        specialization: 'Orthodontics',
        workingDays: [1, 3, 5, 6],
      },
    ]);

    console.log('Seeded 2 dentists');
  }

  const port = process.env.PORT || 5000;

  app.listen(port, () => {
    console.log(`API running on port ${port}`);
  });
}

start().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
