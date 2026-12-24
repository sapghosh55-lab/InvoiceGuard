"""Deterministic multilingual supplier dispute message generator (EN / HI / BN)."""

from urllib.parse import quote

from schemas import AuditFlag, DisputeGenerateRequest, DisputeGenerateResponse


def _format_inr(amount: float) -> str:
    """Format numeric INR amount cleanly for supplier messages."""
    return f"₹{amount:,.2f}"


def _format_issue_en(flag: AuditFlag) -> str:
    if flag.category in ("PRICE_HIKE", "CUMULATIVE_PRICE_CREEP") and flag.item_name:
        prev = _format_inr(flag.previous_rate or 0.0)
        new = _format_inr(flag.new_rate or 0.0)
        pct = f"+{flag.percentage_increase:.2f}%" if flag.percentage_increase is not None else ""
        impact = _format_inr(flag.financial_impact)
        label = "Cumulative Price Creep" if flag.category == "CUMULATIVE_PRICE_CREEP" else "Price Hike"
        return (
            f"- {label} ({flag.item_name}): Billed {new} vs baseline rate {prev} "
            f"({pct}, extra cost {impact})."
        )
    if flag.category == "MATH_ERROR":
        return f"- Arithmetic / Tax Mismatch: {flag.message}"
    if flag.category == "GSTIN_INVALID":
        return f"- GSTIN Compliance Issue: {flag.message}"
    if flag.category == "GSTIN_CANCELLED":
        return f"- Cancelled/Suspended GSTIN: {flag.message}"
    if flag.category == "TAX_SLAB_MISMATCH":
        return f"- HSN GST Slab Mismatch: {flag.message}"
    if flag.category == "DUPLICATE":
        return f"- Duplicate Billing Alert: {flag.message}"
    if flag.category == "RCM_COMPLIANCE":
        return f"- GST RCM Requirement: {flag.message}"
    if flag.category == "MSME_43BH":
        return f"- MSME Sec. 43B(h) Notice: {flag.message}"
    return f"- Audit Note: {flag.message}"


def _format_issue_hi(flag: AuditFlag) -> str:
    if flag.category in ("PRICE_HIKE", "CUMULATIVE_PRICE_CREEP") and flag.item_name:
        prev = _format_inr(flag.previous_rate or 0.0)
        new = _format_inr(flag.new_rate or 0.0)
        pct = f"+{flag.percentage_increase:.2f}%" if flag.percentage_increase is not None else ""
        impact = _format_inr(flag.financial_impact)
        return (
            f"- मूल्य वृद्धि ({flag.item_name}): बिल दर {new} बनाम पिछली दर {prev} "
            f"({pct}, अतिरिक्त राशि {impact})।"
        )
    if flag.category == "MATH_ERROR":
        return f"- गणित / GST त्रुटि: बिल के योग या टैक्स गणना में {_format_inr(flag.financial_impact)} का अंतर है ({flag.message})।"
    if flag.category == "GSTIN_INVALID":
        return f"- GSTIN सत्यापन त्रुटि: {flag.message}"
    if flag.category == "GSTIN_CANCELLED":
        return f"- रद्द / निलंबित GSTIN चेतावनी: {flag.message}"
    if flag.category == "TAX_SLAB_MISMATCH":
        return f"- HSN GST स्लैब अंतर: {flag.message}"
    if flag.category == "DUPLICATE":
        return f"- डुप्लिकेट इनवॉइस चेतावनी: यह बिल पहले ही सिस्टम में दर्ज है ({flag.message})।"
    if flag.category == "RCM_COMPLIANCE":
        return "- RCM अनुपालन: GSTIN अनुपस्थित है, कृपया पुष्टि करें ताकि RCM प्रक्रिया पूरी की जा सके।"
    if flag.category == "MSME_43BH":
        return f"- MSME धारा 43B(h) सूचना: {flag.message}"
    return f"- ऑडिट टिप्पणी: {flag.message}"


def _format_issue_bn(flag: AuditFlag) -> str:
    if flag.category in ("PRICE_HIKE", "CUMULATIVE_PRICE_CREEP") and flag.item_name:
        prev = _format_inr(flag.previous_rate or 0.0)
        new = _format_inr(flag.new_rate or 0.0)
        pct = f"+{flag.percentage_increase:.2f}%" if flag.percentage_increase is not None else ""
        impact = _format_inr(flag.financial_impact)
        return (
            f"- মূল্যবৃদ্ধি ({flag.item_name}): বিল করা দর {new}, পূর্বের দর {prev} "
            f"({pct}, অতিরিক্ত খরচ {impact})।"
        )
    if flag.category == "MATH_ERROR":
        return f"- হিসাব / GST গরমিল: মোট হিসাবে {_format_inr(flag.financial_impact)} পার্থক্য পাওয়া গেছে ({flag.message})।"
    if flag.category == "GSTIN_INVALID":
        return f"- GSTIN যাচাইকরণ সমস্যা: {flag.message}"
    if flag.category == "GSTIN_CANCELLED":
        return f"- বাতিল / স্থগিত GSTIN সতর্কতা: {flag.message}"
    if flag.category == "TAX_SLAB_MISMATCH":
        return f"- HSN GST স্ল্যাব অসঙ্গতি: {flag.message}"
    if flag.category == "DUPLICATE":
        return f"- ডুপ্লিকেট ইনভয়েস সতর্কতা: এই বিলটি ইতিমধ্যেই নথিভুক্ত রয়েছে ({flag.message})।"
    if flag.category == "RCM_COMPLIANCE":
        return "- RCM কমপ্লায়েন্স: GSTIN অনুপস্থিত থাকায় RCM স্ব-ইনভয়েসিং প্রয়োজন।"
    if flag.category == "MSME_43BH":
        return f"- MSME ধারা 43B(h) বিজ্ঞপ্তি: {flag.message}"
    return f"- অডিট নোট: {flag.message}"


def generate_dispute_message(payload: DisputeGenerateRequest) -> DisputeGenerateResponse:
    """Build a crisp, polite, data-backed supplier dispute in EN, HI, or BN."""
    total_str = _format_inr(payload.grand_total)
    flags = payload.flags

    if payload.language == "hi":
        email_subject = (
            f"इनवॉइस #{payload.invoice_number} में संशोधन हेतु अनुरोध — {payload.vendor_name}"
        )
        bullets = "\n".join(_format_issue_hi(f) for f in flags) or "- कृपया बिल विवरण की पुनः जांच करें।"
        message = (
            f"नमस्ते {payload.vendor_name} टीम,\n\n"
            f"हमें आपका इनवॉइस #{payload.invoice_number} (कुल राशि {total_str}) प्राप्त हुआ है। "
            f"भुगतान जारी करने से पहले हमारे प्री-पेमेंट ऑडिट में निम्नलिखित विसंगतियाँ पाई गईं:\n\n"
            f"{bullets}\n\n"
            f"कृपया उपरोक्त बिंदुओं की जांच कर संशोधित इनवॉइस / क्रेडिट नोट भेजें, ताकि हम शीघ्र भुगतान जारी कर सकें।\n\n"
            f"धन्यवाद,\nलेखा एवं वित्त टीम"
        )
    elif payload.language == "bn":
        email_subject = (
            f"ইনভয়েস #{payload.invoice_number} সংশোধনের অনুরোধ — {payload.vendor_name}"
        )
        bullets = "\n".join(_format_issue_bn(f) for f in flags) or "- অনুগ্রহ করে বিলের তথ্য পুনরায় যাচাই করুন।"
        message = (
            f"নমস্কার {payload.vendor_name} টিম,\n\n"
            f"আমরা আপনার ইনভয়েস #{payload.invoice_number} (মোট পরিমাণ {total_str}) পেয়েছি। "
            f"পেমেন্ট ছাড়ার আগে আমাদের প্রি-পেমেন্ট অডিটে নিচের অসঙ্গতিগুলো ধরা পড়েছে:\n\n"
            f"{bullets}\n\n"
            f"অনুগ্রহ করে উপরের বিষয়গুলো যাচাই করে একটি সংশোধিত ইনভয়েস বা ক্রেডিট নোট পাঠান, যাতে আমরা দ্রুত পেমেন্ট সম্পন্ন করতে পারি।\n\n"
            f"ধন্যবাদ,\nঅ্যাকাউন্টস ও ফাইন্যান্স টিম"
        )
    else:
        email_subject = (
            f"Revision Requested: Invoice #{payload.invoice_number} — {payload.vendor_name}"
        )
        bullets = "\n".join(_format_issue_en(f) for f in flags) or "- Please verify invoice line items and totals."
        message = (
            f"Hello {payload.vendor_name} Team,\n\n"
            f"We received Invoice #{payload.invoice_number} for {total_str}. "
            f"During our pre-payment audit check prior to releasing payout, we noticed the following discrepancies:\n\n"
            f"{bullets}\n\n"
            f"Could you please review these items and share a revised invoice or credit note so we can process payment promptly?\n\n"
            f"Thank you,\nAccounts & Finance Team"
        )

    encoded_msg = quote(message)
    encoded_subject = quote(email_subject)
    return DisputeGenerateResponse(
        message=message,
        whatsapp_url=f"https://wa.me/?text={encoded_msg}",
        email_subject=email_subject,
        mailto_url=f"mailto:?subject={encoded_subject}&body={encoded_msg}",
    )
