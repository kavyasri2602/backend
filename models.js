
const mongoose = require('mongoose');
const { ObjectId } = mongoose.Schema.Types;

// Dentist Schema
const dentistSchema = new mongoose.Schema({
  name: { type: String, required: true },
  specialization: String,
  workingDays: { type: [Number], default: [1, 2, 3, 4, 5] },
  slotMinutes: { type: Number, default: 30, min: 10, max: 120 },
  leaveDates: { type: [String], default: [] },
});

// Appointment Schema
const appointmentSchema = new mongoose.Schema(
  {
    dentist: { type: ObjectId, ref: 'Dentist', required: true },
    date: { type: String, required: true },
    time: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true },
    reason: { type: String, required: true, trim: true, maxlength: 200 },

    status: {
      type: String,
      enum: ['booked', 'cancelled', 'no-show'],
      default: 'booked',
    },
    treatmentStatus: {
  type: String,
  enum: ['pending', 'completed'],
  default: 'pending',
},

    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

appointmentSchema.index(
  { dentist: 1, date: 1, time: 1 },
  {
    unique: true,
    partialFilterExpression: { active: true },
  }
);

appointmentSchema.index({ phone: 1 });

// Waitlist Schema
const waitlistSchema = new mongoose.Schema(
  {
    dentist: { type: ObjectId, ref: 'Dentist', required: true },
    date: { type: String, required: true },
    name: { type: String, required: true, trim: true },
    phone: { type: String, required: true },
  },
  { timestamps: true }
);

// NEW: Notification Schema
const notificationSchema = new mongoose.Schema(
  {
    recipientRole: {
      type: String,
      enum: ['patient', 'receptionist'],
      required: true,
    },

    recipientPhone: {
      type: String,
      default: null,
    },

    appointment: {
      type: ObjectId,
      ref: 'Appointment',
      default: null,
    },

    type: {
      type: String,
      enum: [
        'booking',
        'cancellation',
        'slot_available',
        'treatment_completed',
        'general',
      ],
      default: 'general',
    },

    title: {
      type: String,
      required: true,
    },

    message: {
      type: String,
      required: true,
    },

    isRead: {
      type: Boolean,
      default: false,
    },
  },
  { timestamps: true }
);

notificationSchema.index({ recipientRole: 1, recipientPhone: 1, createdAt: -1 });

// Export all models
module.exports = {
  Dentist: mongoose.model('Dentist', dentistSchema),
  Appointment: mongoose.model('Appointment', appointmentSchema),
  Waitlist: mongoose.model('Waitlist', waitlistSchema),
  Notification: mongoose.model('Notification', notificationSchema),
};
