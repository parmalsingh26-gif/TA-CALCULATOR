import mongoose from 'mongoose';

const TABillHistorySchema = new mongoose.Schema(
  {
    userId: { type: String, required: true, index: true },
    totalAmount: { type: Number, default: 0 },
    taAmount: { type: Number, default: 0 },
    contingencyAmount: { type: Number, default: 0 },
    journeyCount: { type: Number, default: 0 },
    contingencyCount: { type: Number, default: 0 },
    employeeName: { type: String, default: '' },
    designation: { type: String, default: '' },
    department: { type: String, default: '' },
    pfNo: { type: String, default: '' },
    monthYear: { type: String, default: '' },
    generatedDate: { type: Date, default: Date.now },
    /** Full payload to regenerate the same TA Excel/PDF (optional; older rows may lack this). */
    snapshot: {
      profile: { type: mongoose.Schema.Types.Mixed },
      travelData: { type: mongoose.Schema.Types.Mixed },
    },
  },
  { timestamps: true }
);

export const TABillHistory =
  mongoose.models.TABillHistory || mongoose.model('TABillHistory', TABillHistorySchema);
