"""Airline codes. Tickets use the 2-character code; aircraft broadcast the 3-letter one."""
import re

IATA_TO_ICAO = {
    # North America
    "AA": "AAL", "AC": "ACA", "AS": "ASA", "B6": "JBU", "DL": "DAL", "F9": "FFT", "G4": "AAY",
    "HA": "HAL", "MX": "MXY", "NK": "NKS", "PD": "POE", "SY": "SCX", "TS": "TSC", "UA": "UAL",
    "WN": "SWA", "WS": "WJA", "XP": "CXP",
    # Latin America and Caribbean
    "AM": "AMX", "AR": "ARG", "AV": "AVA", "BW": "BWA", "CM": "CMP", "G3": "GLO", "LA": "LAN",
    "VB": "VIV", "Y4": "VOI",
    # Europe
    "AF": "AFR", "AY": "FIN", "AZ": "ITY", "BA": "BAW", "DE": "CFG", "DY": "NOZ", "EI": "EIN",
    "FI": "ICE", "FR": "RYR", "IB": "IBE", "KL": "KLM", "LH": "DLH", "LO": "LOT", "LX": "SWR",
    "OS": "AUA", "SK": "SAS", "SN": "BEL", "TK": "THY", "TP": "TAP", "U2": "EZY", "VS": "VIR",
    "VY": "VLG", "W6": "WZZ",
    # Middle East and Africa
    "EK": "UAE", "ET": "ETH", "EY": "ETD", "KQ": "KQA", "LY": "ELY", "MS": "MSR", "QR": "QTR",
    "RJ": "RJA", "SA": "SAA", "SV": "SVA", "AT": "RAM",
    # Asia and Pacific
    "AI": "AIC", "BR": "EVA", "CA": "CCA", "CI": "CAL", "CX": "CPA", "CZ": "CSN", "GA": "GIA",
    "JL": "JAL", "JQ": "JST", "KE": "KAL", "MH": "MAS", "MU": "CES", "NH": "ANA", "NZ": "ANZ",
    "OZ": "AAR", "PR": "PAL", "QF": "QFA", "SQ": "SIA", "TG": "THA", "VA": "VOZ", "VN": "HVN",
}


def callsign(flight_number: str) -> str | None:
    """"UA 123" -> "UAL123"; None when the airline isn't listed."""
    match = re.fullmatch(r"([A-Z0-9]{2})0*(\d{1,4})", flight_number)
    icao = match and IATA_TO_ICAO.get(match[1])
    return f"{icao}{match[2]}" if icao else None
