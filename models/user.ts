import mongoose from 'mongoose';

const UserSchema = new mongoose.Schema(
  {
    uid: { type: String, required: true, unique: true, index: true },
    email: { type: String },
    employeeName: { type: String, default: '' },
    designation: { type: String, default: '' },
    basicPay: { type: String, default: '' },
    payLevel: { type: String, default: '' },
    department: { type: String, default: '' },
    pfNo: { type: String, default: '' },
    ticketNo: { type: String, default: '' },
    passNo: { type: String, default: '' },
    headquarter: { type: String, default: '' },
    appointmentDate: { type: String, default: '' },
    billUnit: { type: String, default: '' },
    billFormatPreference: { type: String, enum: ['GA31', 'WR'], default: 'GA31' },
  },
  { timestamps: true }
);

export type UserDoc = mongoose.InferSchemaType<typeof UserSchema>;
export const User = mongoose.models.User || mongoose.model('User', UserSchema);
